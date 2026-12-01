{
  description = "Pialo — web and desktop UI for the Pi agent";

  inputs = {
    nixpkgs.url = "github:NixOS/nixpkgs/nixos-unstable";
    bun2nix.url = "github:nix-community/bun2nix";
    bun2nix.inputs.nixpkgs.follows = "nixpkgs";
  };

  outputs =
    {
      self,
      nixpkgs,
      bun2nix,
    }:
    let
      systems = [
        "x86_64-linux"
        "aarch64-linux"
        "aarch64-darwin"
      ];
      version = (builtins.fromJSON (builtins.readFile ./package.json)).version;
    in
    {
      overlays.default = final: _prev: {
        pialo = self.packages.${final.system}.pialo;
      };

      packages = nixpkgs.lib.genAttrs systems (
        system:
        let
          pkgs = nixpkgs.legacyPackages.${system};
          # The desktop's Electron: the major is read from packages/electron
          # devDependencies ("electron": "^45.0.0") at eval time, so an
          # upstream bump fails evaluation with the next step named instead of
          # reaching the runtime as a startup crash. Only the major is
          # asserted: nixpkgs' minor is allowed to trail the caret range, the
          # same-major headers carry the major's APIs the app's code uses, and
          # they drive the node-pty rebuild either way.
          electronSpec =
            (builtins.fromJSON (builtins.readFile ./packages/electron/package.json)).devDependencies.electron;
          electronMajor = nixpkgs.lib.versions.major (nixpkgs.lib.removePrefix "^" electronSpec);
          electron =
            pkgs.${"electron_${electronMajor}"}
              or (throw "packages/electron pins electron ${electronSpec}, but nixpkgs has no electron_${electronMajor}. Pin an older electron in packages/electron or wait for nixpkgs-unstable to carry the major.");
        in
        (rec {
          pialo = pkgs.callPackage ./nix/package.nix {
            inherit self version;
            bun2nix = bun2nix.packages.${system}.default;
          };
          pialo-desktop = pkgs.callPackage ./nix/gui.nix {
            inherit self version;
            src = pialo.passthru.src;
            pialoCore = pialo.passthru.core;
            inherit electron;
          };
          gui = pialo-desktop;
          default = pialo;
        })
      );

      apps = nixpkgs.lib.genAttrs systems (system: rec {
        pialo = {
          type = "app";
          program = "${self.packages.${system}.pialo}/bin/pialo";
        };
        gui = {
          type = "app";
          program = "${self.packages.${system}.pialo-desktop}/bin/pialo-desktop";
        };
        default = pialo;
      });

      formatter = nixpkgs.lib.genAttrs systems (
        system: nixpkgs.legacyPackages.${system}.nixfmt-rfc-style
      );

      devShells = nixpkgs.lib.genAttrs systems (
        system:
        let
          pkgs = nixpkgs.legacyPackages.${system};
        in
        {
          default = pkgs.mkShell {
            packages = with pkgs; [
              bun
              nodejs
              git
              python3
              nixfmt-rfc-style
            ];
          };
        }
      );

      nixosModules = {
        pialo = import ./nix/module.nix self;
        default = self.nixosModules.pialo;
      };
    };
}
