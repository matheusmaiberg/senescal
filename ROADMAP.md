# Roadmap

This is a living document describing where Senescal is heading. It is not a
commitment or a schedule — priorities shift with feedback and with what the
maintainer is using the tool for. Items are not ordered by date.

Discuss or propose changes in
[GitHub Discussions](https://github.com/matheusmaiberg/senescal/discussions).

## Now

- **Stabilize the 1.0 surface.** Finish the rename migration, settle the command
  model (`<domain> <action> <subcommand>`), and document each domain.
- **Publish the renamed CLI.** Ship `senescal` on npm and deprecate the old
  `prismanage` package with a pointer to the new name.
- **Open-source hygiene.** Keep CI green, keep the contributing/security/governance
  docs current, and keep the release process reproducible.

## Next

- **Better onboarding.** A guided `senescal setup` that takes a new project from
  zero to a working agent context with fewer manual steps.
- **More declared gates.** Grow the set of `check` validations and make it easier
  for projects to declare their own.
- **Editor integrations.** Improve the `senescal-vscode` experience and keep it in
  step with the CLI.

## Later

- **Pluggable backends.** Beyond GitHub as the single source of truth, explore
  other issue trackers behind the same command model.
- **Non-Claude agents.** Broaden first-class support to other coding agents while
  keeping the shell-command model as the universal fallback.
- **Cross-platform polish.** Keep Windows, macOS and Linux on an equal footing.

## Out of scope

- Making model calls of our own. Senescal orchestrates the agents you already run;
  it does not become one.
