# Changelog

All notable changes to this project are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

The `senescal` CLI keeps its own detailed, release-by-release history in
[`packages/cli/CHANGELOG.md`](packages/cli/CHANGELOG.md); this file tracks the
project as a whole.

## [Unreleased]

### Changed

- **Renamed the project from `prismanage` to `senescal`.** The npm package name,
  the `bin` entry (`bin/senescal.mjs`), the command (`senescal`), the monorepo
  package names (`senescal-monorepo`, `senescal-vscode`, `senescal-web`), the
  environment variables (`PRISMANAGE_*` → `SENESCAL_*`) and the repository URL
  all changed. The rename was done before 1.0, while the published package had
  no known external consumers.
- The state directory moved from `.prismanage/` to `.senescal/`. This is a
  breaking change for existing checkouts — see the migration note below.
- The repository is now open source under the MIT license.
- The npm package is published as **`@matheusmaiberg/senescal`**: npm rejected the
  unscoped names `senescal` (too similar to `seneca`) and `prumo` (too similar
  to `pump`). The installed command remains `senescal`.

### Added

- Open-source project files: `LICENSE`, `CONTRIBUTING.md`, `CODE_OF_CONDUCT.md`,
  `SECURITY.md`, `SUPPORT.md`, `GOVERNANCE.md`, `ROADMAP.md`, `CITATION.cff`,
  issue/PR templates, Dependabot config and a CI workflow.
- An English `README.md`; the previous Portuguese README is preserved as
  `README.pt-BR.md`.

### Fixed

- Six pre-existing lint errors (unused imports/variables/arguments and an empty
  `catch` block) so `pnpm -r lint` passes.

### Migration — state directory

`.prismanage/` is now `.senescal/`. After upgrading, rename the directory in each
project that uses Senescal:

```bash
mv .prismanage .senescal      # Git Bash / Unix
ren .prismanage .senescal     # cmd.exe
```

## [0.9.0]

The first tracked public release of the CLI. See
[`packages/cli/CHANGELOG.md`](packages/cli/CHANGELOG.md) for the full history.
