{
  inputs.nixpkgs.url = "github:NixOS/nixpkgs/nixos-26.05";

  # Newer time zone rules for Node: BC stays on -07.
  inputs.icu-data = {
    url = "github:unicode-org/icu-data";
    flake = false;
  };

  outputs = { self, nixpkgs, icu-data }:
    let pkgs = nixpkgs.legacyPackages.x86_64-linux;
    in {
      devShells.x86_64-linux.default = pkgs.mkShell {
        packages = with pkgs; [ nodejs_22 rsync git ];
        ICU_TIMEZONE_FILES_DIR =
          "${icu-data}/tzdata/icunew/2026e/44/le";
      };
    };
}
