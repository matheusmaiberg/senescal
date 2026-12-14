# Contributing to Senescal

Thanks for your interest in improving Senescal. This document explains how to
set up the project, run the checks, and get a change merged.

By participating you agree to follow our [Code of Conduct](CODE_OF_CONDUCT.md).

## Repository layout

This is a [pnpm](https://pnpm.io) monorepo (npm/npx/yarn are not used):

```
packages/cli      # the `senescal` npm package — the command router
packages/vscode   # the `senescal-vscode` extension
packages/web      # web workspace
docs              # architecture, ADRs, specs (Portuguese)
```

The CLI discovers commands from the filesystem: a command exists when the file
`packages/cli/src/<domain>/<action>/<subcommand>.mjs` exists. There is no central
command registry to update.

## Development setup

Requires **Node.js >= 20** and **pnpm 10**.

```bash
pnpm install
cd packages/cli && pnpm link --global   # optional: expose `senescal` on your PATH
```

## Checks

Run these before opening a pull request — CI runs the same ones.

```bash
# Lint (whole workspace)
pnpm -r lint

# CLI test suite
cd packages/cli && node --test                  # all tests
cd packages/cli && node --test test/<file>.mjs  # a single file
```

## Making a change

1. Open an issue first for anything non-trivial, so we can agree on scope.
2. Branch from `master`. Use a descriptive name: `feat/…`, `fix/…`, `docs/…`,
   `refactor/…`, `chore/…`.
3. Keep the change focused. Match the surrounding code style and, in the CLI,
   the domain/action/subcommand model.
4. Add or update tests for behaviour changes.
5. Update documentation when you change user-facing behaviour.

## Commit messages

Commits follow [Conventional Commits](https://www.conventionalcommits.org/):

```
<type>(<scope>): <short summary>
```

`type` is one of `feat`, `fix`, `docs`, `refactor`, `test`, `chore`, `perf`.
`scope` is usually the affected domain or package (for example `cli`, `github`,
`agent`, `release`).

## Pull requests

- Describe the problem and the solution; link the issue it closes.
- Note any behaviour change, migration, or follow-up work.
- Make sure `pnpm -r lint` and the CLI test suite pass.

## Reporting bugs and requesting features

Use the [issue templates](.github/ISSUE_TEMPLATE). For security issues, do **not**
open a public issue — follow [SECURITY.md](SECURITY.md).
