// Club calendar, built from the Google iCal feed at build time.
const fs = require("fs");
const path = require("path");
const ical = require("node-ical");
const overrides = require("./calendarOverrides.json");

const ZONE = "America/Vancouver";
const DAY_MS = 24 * 60 * 60 * 1000;

// Whole words only, so "board" does not hide "Snowboard".
const HIDE_TITLE =
  /\b(away|board|coach|coaches|coaching|haircut)\b|https?:/i;
// Checked in title, location and description.
const HIDE_ANY = /\bzoom\b/i;

// Local builds read .env. CI gets the variable from a secret.
const envFile = path.join(__dirname, "../../.env");
if (fs.existsSync(envFile)) process.loadEnvFile(envFile);

const clock = new Intl.DateTimeFormat("en-US", {
  timeZone: ZONE,
  hour: "numeric",
  minute: "2-digit",
});

// node-ical gives a string, or { val, params }.
const text = (v) => String(v?.val ?? v ?? "").trim();

// "YYYY-MM-DD" in a time zone. If timeZone is undefined,
// this is the build machine's local day.
function ymd(date, timeZone) {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(date);
  const get = (type) => parts.find((p) => p.type === type).value;
  return `${get("year")}-${get("month")}-${get("day")}`;
}

const shift = (day, n) =>
  new Date(Date.parse(day) + n * DAY_MS)
    .toISOString()
    .slice(0, 10);

// BC has stayed on -07 since 2026. Old time zone data would
// show timed events an hour off.
function checkTimeZoneData() {
  const noonUtc = new Date("2027-01-15T12:00:00Z");
  if (clock.format(noonUtc).startsWith("5:00")) return;
  throw new Error("Node has old time zone data for " + ZONE);
}

async function fetchFeed(url) {
  let body;
  try {
    const res = await fetch(url, {
      signal: AbortSignal.timeout(20000),
    });
    if (!res.ok) throw new Error("HTTP " + res.status);
    body = await res.text();
  } catch (err) {
    // Never print err.message as is: it can hold the secret URL.
    const safe = /^HTTP \d+$/.test(err.message);
    const why = safe ? err.message : err.name;
    throw new Error("Calendar fetch failed: " + why);
  }
  if (!body.includes("END:VCALENDAR")) {
    throw new Error("Calendar feed is not a complete iCal file");
  }
  return body;
}

// One occurrence to one table row, or null if hidden.
// Only title, dates and time ever leave this function.
function toRow(item, master) {
  const source = item.event || master;
  const title = text(item.summary) || text(source.summary);
  const status = text(source.status).toUpperCase();
  const visibility = text(source.class).toUpperCase();
  const everything = [
    title,
    text(source.location),
    text(source.description),
  ].join(" ");

  if (!title || status === "CANCELLED") return null;
  if (["PRIVATE", "CONFIDENTIAL"].includes(visibility)) {
    return null;
  }
  if (HIDE_TITLE.test(title) || HIDE_ANY.test(everything)) {
    return null;
  }

  const start = item.start;
  const end = item.end || start;
  let first;
  let last;
  let time = "";
  if (item.isFullDay) {
    first = ymd(start, start.tz);
    // iCal end dates are exclusive.
    last = shift(ymd(end, end.tz || start.tz), -1);
  } else {
    first = ymd(start, ZONE);
    last = ymd(new Date(Math.max(start, end - 1)), ZONE);
    time = `${clock.format(start)} to ${clock.format(end)}`;
  }
  if (last < first) last = first;

  return {
    title: overrides[title] || title,
    start: first,
    end: last,
    time,
  };
}

function upcoming(body, now) {
  const events = Object.values(ical.sync.parseICS(body))
    .filter((e) => e.type === "VEVENT");
  if (!events.length) {
    throw new Error("Calendar feed has no events");
  }

  // Wider than needed. The real cut is on row.end below.
  const range = {
    from: new Date(now.getTime() - 60 * DAY_MS),
    to: new Date(now.getTime() + 730 * DAY_MS),
    expandOngoing: true,
  };
  const today = ymd(now, ZONE);

  return events
    .flatMap((ev) =>
      ical.expandRecurringEvent(ev, range)
        .map((item) => toRow(item, ev))
    )
    .filter((row) => row && row.end >= today)
    .sort((a, b) =>
      a.start.localeCompare(b.start) ||
      a.title.localeCompare(b.title)
    );
}

function byMonth(rows) {
  const name = new Intl.DateTimeFormat("en-US", {
    timeZone: "UTC",
    month: "long",
    year: "numeric",
  });
  const months = new Map();
  for (const row of rows) {
    const label = name.format(new Date(row.start));
    if (!months.has(label)) months.set(label, []);
    months.get(label).push(row);
  }
  return Array.from(months, ([label, events]) => ({
    label,
    events,
  }));
}

module.exports = async function () {
  const url = process.env.CALENDAR_ICS_URL;
  if (!url) {
    if (process.env.CI) {
      throw new Error("CALENDAR_ICS_URL is not set");
    }
    return { available: false, months: [] };
  }
  checkTimeZoneData();
  const rows = upcoming(await fetchFeed(url), new Date());
  return { available: true, months: byMonth(rows) };
};
