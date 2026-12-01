# Nix builds

Run the server with `nix run .#pialo` or build the desktop with `nix build .#pialo-desktop`.

Server and desktop outputs support `x86_64-linux`, `aarch64-linux` and `aarch64-darwin`. On macOS, the desktop output contains `Applications/Pialo.app`; `nix run .#gui` starts its executable. The Nix app is ad-hoc signed, not notarized.

Bun dependencies come from `bun.lock`. The pinned bun2nix converter runs in a Nix derivation, and `fetchBunDeps` fetches each package using its lockfile integrity hash. The dependency installation runs offline with lifecycle scripts disabled. Dependency patches listed in `package.json` are applied when building the cache.

The generated dependency expression stays in the Nix store. Changing `bun.lock` requires no generated file or aggregate dependency hash update. Evaluation requires import-from-derivation and may build the converter before returning a result.

Validate changes with `nix build .#pialo .#pialo-desktop` and `nix run .#pialo -- --version`. Desktop launch requires a graphical session.

The `nix-eval` workflow evaluates and builds both packages on native runners for all 3 systems. Evaluation may build the bun2nix converter through import-from-derivation, including with `nix flake check --no-build`.
