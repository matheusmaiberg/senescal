# Senescal

**The control layer between you, your AI, and GitHub.**

Senescal is a deterministic command-line pipeline for AI-assisted development.
It hands your coding agents the project context they need, isolates concurrent
sessions so they cannot overwrite each other, gates every change behind declared
checks, and drives the GitHub workflow — issue, branch, pull request, milestone,
release — from a single command.

It runs locally, treats GitHub as the single source of truth, and makes no model
calls of its own: it orchestrates the agents you already run.

- **Deterministic.** The CLI decides; the agent executes. Every command prints the
  next step instead of leaving the pipeline to be rediscovered.
- **Composable.** Every capability is a `senescal <domain> <action> <subcommand>`
  triple. The file that exists *is* the registration — no central command list.
- **Framework-agnostic.** Built around Claude Code, but usable by any agent that
  can run a shell command.

> Portuguese documentation lives in [`README.pt-BR.md`](README.pt-BR.md).

## The problem

AI agents are fast, but they misbehave when they do not know the project:

- They guess conventions, write files in the wrong place, and forget project rules.
- Two or three concurrent sessions become chaos — each needs the same context again,
  and one can clobber what another just wrote.
- The GitHub side drifts: unordered issues, forgotten branches, unreviewed PRs,
  abandoned milestones.

Senescal makes the project's context explicit (specs, rules, configuration) so the
agents read it automatically, isolates each session in its own worktree, and keeps
the GitHub workflow in step.

## What it does

- **Context for agents** — materializes specs, steering rules and agent definitions
  into the project, resolved at runtime (not baked paths).
- **Session isolation** — gives every agent session its own git worktree, with a
  registry that prevents two sessions from touching the same files.
- **Deterministic gates** — `check` commands validate code, content, links, images
  and docs before anything ships; a failure stops the pipeline.
- **GitHub workflow** — issues-playbook, dependency-ordered queues (`--depends-on`),
  branches, PRs, reviews and milestones, driven by the API.
- **Multi-target releases** — conventional-commit changelog, versioning and publish
  across the targets a project declares.

## Quick start

```bash
# Install the CLI (Node.js >= 20) — published on npm as `@matheusmaiberg/senescal`
# (the unscoped names `senescal` and `prumo` were rejected as too similar to
# `seneca` and `pump`); the installed command is still `senescal`.
npm install -g @matheusmaiberg/senescal

# Check the environment and see what is available
senescal status
senescal list

# Provision the agent context into a project
senescal setup check env
senescal setup run claude        # writes agents/, skills/, commands/, hooks/
```

A feature, end to end:

```bash
senescal github sync start "feat: my feature"   # issue + branch + isolated worktree
senescal github sync pr "feat: my feature"      # pull request + board card
senescal github sync done                       # merge, close, clean up
```

## Command model

Commands are `senescal <domain> <action> <subcommand>`. Valid actions: `check`
(read-only validation), `make` (generate artifacts), `run` (pipelines / side
effects), `sync` (git and GitHub), `list`, `create`, `guard`, `phase`
(agent-session phases).

| Domain | What it covers | Example |
|---|---|---|
| `agent` | agent sessions and worktrees | `senescal agent sync start` |
| `github` | issues, branches, PRs, milestones | `senescal github sync pr` |
| `content` | posts, frontmatter, images, links | `senescal content check frontmatter` |
| `build` | site / blog build | `senescal build run full` |
| `docs` | documentation and specs | `senescal docs make spec` |
| `setup` | configuration and diagnostics | `senescal setup check env` |
| `release` | versioning, changelog, publish | `senescal release run publish` |
| `wrangler` | Cloudflare deploys | `senescal wrangler sync deploy` |
| `tools` | misc tooling | `senescal tools check plugins` |

Discover everything with `senescal list` (or `senescal list --names` for a compact,
machine-friendly listing). Use `--json` on commands that support it for structured
output.

## Monorepo layout

This repository is a [pnpm](https://pnpm.io) monorepo:

```
packages/
  cli/       # the `senescal` npm package — the domain-first command router
  vscode/    # `senescal-vscode` — VS Code / Cursor extension
  web/       # web workspace for browsing project documentation and specs
docs/        # architecture, ADRs, specs, milestones (Portuguese)
```

The CLI registers commands by filesystem layout:

```
packages/cli/src/<domain>/<action>/<subcommand>.mjs
```

If the file exists, the command exists.

## Contributing

Contributions are welcome. Start with [`CONTRIBUTING.md`](CONTRIBUTING.md), and
read [`GOVERNANCE.md`](GOVERNANCE.md) and our
[`CODE_OF_CONDUCT.md`](CODE_OF_CONDUCT.md). Security reports go through
[`SECURITY.md`](SECURITY.md).

## License

[MIT](LICENSE) © 2026 Matheus Maiberg.
