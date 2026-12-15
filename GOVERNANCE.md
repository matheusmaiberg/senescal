# Governance

## Model

Senescal is a small, single-maintainer project. It uses a **benevolent
dictator** model: the maintainer ([@matheusmaiberg](https://github.com/matheusmaiberg))
has final say on the project's direction and on what gets merged.

This is intentional for a project at this stage. The goal is a coherent product
and a fast, predictable review loop — not a committee.

## Roles

- **Maintainer** — reviews and merges pull requests, cuts releases, manages the
  issue tracker and the project's direction. Currently the project author.
- **Contributors** — anyone who opens an issue or pull request. Contributions of
  any size are welcome; see [`CONTRIBUTING.md`](CONTRIBUTING.md).

As the project grows, active contributors who consistently work on an area may be
invited to help triage or review within it. Roles are earned through sustained,
constructive participation.

## Decision making

- **Small changes** (bug fixes, docs, tests, minor features): decided by review on
  the pull request.
- **Larger changes** (new commands/domains, breaking changes, changes to the
  command model): discuss in an issue first, so the design is agreed before code
  is written.
- **Direction** (roadmap, releases, dependencies): set by the maintainer, informed
  by issues and discussions.

When there is disagreement, the maintainer decides. Reasoning will be written
down in the relevant issue or pull request.

## Releases

- The project follows [Semantic Versioning](https://semver.org/spec/v2.0.0.html).
- Releases are cut by the maintainer from the default branch.
- While the project is pre-1.0, breaking changes may land in a minor release;
  they are called out in the [CHANGELOG](CHANGELOG.md).

## Changing this document

Changes to governance are proposed by opening an issue or pull request and are
accepted at the maintainer's discretion.
