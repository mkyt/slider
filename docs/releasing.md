# Releasing

How to publish to npm, and what the published package contains. Options considered: [distribution.md](distribution.md). Specification of the package layout: [design.md §8.5](design.md#85-published-package).

The package is published as **`slider-cli`** (command: `slider`) under the MIT license. Both come from the `release` field of `packages/cli/package.json`; `LICENSE` at the repository root is bundled.

## Version

- **Only `packages/cli/package.json` has a version.** The other workspace packages are never published and stay at `0.0.0` (inside the package they are written with the same version)
- Semantic Versioning. Before 1.0.0, minor versions may break compatibility (the plugin API is provisional). Record breaking changes under **Changed** / **Removed** in the CHANGELOG
- `slider --version` prints this version

## CHANGELOG

- For user-visible changes (syntax, commands, options, theme / plugin API, rendering), add an entry to `## [Unreleased]` in `CHANGELOG.md` in the same commit. Categories: Added / Changed / Deprecated / Removed / Fixed / Security
- Internal refactoring and tests are not listed (the commit messages cover them)

## Steps

```sh
# 1. Set the version (turns Unreleased into "## [x.y.z] - date" and opens a new Unreleased)
pnpm release:version 0.1.0          # or patch / minor / major

# 2. Build the package (pnpm build → release/<name>/ and release/<name>-<version>.tgz)
pnpm release:pack

# 3. Check it as a user would (npm install into a temporary directory, then init / doctor / build / export)
pnpm release:smoke                  # add -- --no-render to skip the checks that need Chromium

# 4. Record and push the tag: GitHub Actions publishes (below)
git commit -am "Release x.y.z" && git tag vx.y.z
git push && git push origin vx.y.z
```

- `pnpm test` and `pnpm typecheck` must pass; look at an export of `pnpm slider styleguide` (there are no visual regression tests yet)
- Steps 2–3 are optional locally (the workflow repeats them), but catch problems before a tag exists

### Publishing from GitHub Actions

`.github/workflows/release.yml` runs on a pushed `v*` tag: it checks that the tag equals the version in `packages/cli/package.json` and that CHANGELOG.md has its section, then build → typecheck → test → pack → smoke (with Chromium) → `npm publish` → a GitHub release with the CHANGELOG section and the tarball.

- It uses **npm trusted publishing** (OIDC): no npm token is stored in GitHub. One-time setup on npmjs.com: package `slider-cli` → Settings → Trusted publishing → GitHub Actions, organization/user `mkyt`, repository `slider`, workflow `release.yml`. Provenance is attached automatically
- If the workflow fails before `npm publish`, fix it, then move the tag (`git tag -f vx.y.z && git push -f origin vx.y.z`). Once npm has the version, never move the tag; release a patch instead
- `.github/workflows/ci.yml` runs build, typecheck and tests on every push to main and on pull requests

### Publishing by hand

`npm publish ./release/<name>-<version>.tgz` after `npm login` (scoped names need `--access public`). See the pitfalls below.

- Published versions cannot be taken back (npm unpublish only within 72 hours, with restrictions). Fix mistakes with a patch release

## Package contents (`scripts/pack.mjs`)

```
<name>/
  package.json      name / version / license / repository from packages/cli; dependencies = the union of the
                    third-party dependencies of the internal packages + the internal packages (bundleDependencies)
  bin/ dist/ templates/        the CLI (the `files` of packages/cli)
  api.js / api.d.ts            `export * from "@slider/core"` (the plugin API; the "." export)
  README.md / CHANGELOG.md / LICENSE
  node_modules/@slider/*       the bundled internal packages (only their `files`, without source maps)
```

- Third-party dependencies of the internal packages are hoisted into the package's `dependencies`. If two packages ask for the same dependency with different ranges, pack stops (align the ranges)
- `@slider/app` and `@slider/renderer` are pre-bundled for the browser, so their dependencies (CodeMirror, Preact, …) are not included
- A new internal package needs `files` in its `package.json` (pack stops otherwise)
- Size: tarball 1.9 MB, 96 MB after npm install (as of 0.1.0), plus Chromium (`slider setup`)

## Pitfalls

- Write the tarball path with `./` (`npm publish ./release/…tgz`). Without it npm reads `release/x.tgz` as a GitHub `user/repo` shorthand and fails with a git error
- With 2FA by passkey (no one-time codes), `npm publish` prints a URL and waits until you sign in in the browser; it needs a terminal (a non-interactive run fails with `EOTP`)
- npm does **not bundle packages listed in `bundleDependencies` unless they are also in `dependencies`** (the tarball ends up nearly empty). pack lists the internal packages in both
- If the `package.json` next to a deck says `"type": "commonjs"` (the default of `npm init -y`), a `.js` plugin is loaded as CommonJS and fails. Use the `.mjs` extension for plugins (as `slider init --plugin` does)
- Running `pnpm --filter … deploy --prod` inside the repository prunes the root node_modules to production dependencies. Measure sizes in the smoke test's temporary directory instead
