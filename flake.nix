{
  description = "Enzyme local-first WBS planning and GitHub execution";

  inputs = {
    nixpkgs.url = "github:NixOS/nixpkgs/nixos-unstable";
    # Keep this tag aligned with @playwright/test in package.json.
    # Tags <= 1.58.1 fetch prebuilt driver zips that Playwright's CDN no longer serves (404);
    # 1.58.2+ build the driver from GitHub source.
    playwright-web-flake.url = "github:pietdevries94/playwright-web-flake/1.58.2";
  };

  outputs = { self, nixpkgs, playwright-web-flake, ... }:
    let
      systems = [ "x86_64-linux" "aarch64-linux" "x86_64-darwin" "aarch64-darwin" ];
      forAllSystems = nixpkgs.lib.genAttrs systems;
      packageJson = builtins.fromJSON (builtins.readFile ./package.json);
    in {
      packages = forAllSystems (system:
        let
          pkgs = import nixpkgs { inherit system; };
          fs = pkgs.lib.fileset;
          pnpmDepsSrc = fs.toSource {
            root = ./.;
            fileset = fs.unions [
              ./package.json
              ./pnpm-lock.yaml
              ./pnpm-workspace.yaml
            ];
          };
          buildSrc = fs.toSource {
            root = ./.;
            fileset = fs.unions [
              ./package.json
              ./pnpm-lock.yaml
              ./pnpm-workspace.yaml
              ./svelte.config.js
              ./vite.config.ts
              ./tsconfig.json
              ./src
              ./schemas
              ./data/example-project.json
            ];
          };
          enzyme = pkgs.stdenv.mkDerivation (finalAttrs: {
            pname = "enzyme";
            version = packageJson.version;
            src = buildSrc;

            pnpmDeps = pkgs.fetchPnpmDeps {
              inherit (finalAttrs) pname version;
              src = pnpmDepsSrc;
              pnpm = pkgs.pnpm;
              fetcherVersion = 4;
              hash = "sha256-bB9Q6/6Zz+6N3HIlKZxo2YbnbEXkWfeyfULbpFrKbFg=";
            };

            nativeBuildInputs = [
              pkgs.nodejs_22
              pkgs.pnpm
              pkgs.pnpmConfigHook
              pkgs.makeWrapper
            ];

            buildPhase = ''
              runHook preBuild
              pnpm run build
              runHook postBuild
            '';

            installPhase = ''
              runHook preInstall
              CI=true pnpm prune --prod
              mkdir -p "$out/libexec/enzyme" "$out/bin"
              cp -r build package.json node_modules "$out/libexec/enzyme/"
              makeWrapper "${pkgs.nodejs_22}/bin/node" "$out/bin/enzyme" \
                --add-flags "$out/libexec/enzyme/build/cli.js"
              runHook postInstall
            '';

            meta = {
              description = "Local-first WBS planning and GitHub execution web application";
              license = pkgs.lib.licenses.mit;
              mainProgram = "enzyme";
            };
          });
        in {
          inherit enzyme;
          default = enzyme;
        });

      apps = forAllSystems (system: {
        default = {
          type = "app";
          program = "${self.packages.${system}.default}/bin/enzyme";
        };
      });

      devShells = forAllSystems (system:
        let
          pkgs = import nixpkgs { inherit system; };
          playwrightPackages = playwright-web-flake.packages.${system};
        in {
          default = pkgs.mkShell {
            packages = [
              pkgs.nodejs_22
              pkgs.pnpm
              playwrightPackages.playwright-test
              playwrightPackages.playwright-driver
            ];

            PLAYWRIGHT_BROWSERS_PATH = "${playwrightPackages.playwright-driver.browsers}";
            PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD = "1";
            PLAYWRIGHT_SKIP_VALIDATE_HOST_REQUIREMENTS = "1";

            shellHook = ''
              echo "Enzyme: Node $(node --version), pnpm $(pnpm --version), Playwright $(playwright --version | cut -d' ' -f2)"
              echo "Playwright browsers: $PLAYWRIGHT_BROWSERS_PATH"
            '';
          };
        });

      checks = forAllSystems (system:
        let
          pkgs = import nixpkgs { inherit system; };
          playwrightPackages = playwright-web-flake.packages.${system};
          expectedVersion = "1.58.2";
          packageJson = builtins.fromJSON (builtins.readFile ./package.json);
          packageVersion = packageJson.devDependencies."@playwright/test";
          expectedPnpmVersion = "11.17.0";
        in {
          playwright-version-consistency =
            assert packageVersion == expectedVersion;
            assert playwrightPackages.playwright-test.version == expectedVersion;
            pkgs.runCommand "enzyme-playwright-version" { } ''
              touch "$out"
            '';
          pnpm-version-consistency =
            assert packageJson.packageManager == "pnpm@${expectedPnpmVersion}";
            assert pkgs.pnpm.version == expectedPnpmVersion;
            pkgs.runCommand "enzyme-pnpm-version" { } ''
              touch "$out"
            '';
        });
    };
}
