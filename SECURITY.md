# Security Policy

## Supported versions

Senescal is pre-1.0. Security fixes are applied to the latest published version
of the `senescal` CLI and to the default branch of this repository.

| Version | Supported |
| ------- | --------- |
| latest `0.x` | ✅ |
| older      | ❌ |

## Reporting a vulnerability

**Please do not report security vulnerabilities through public GitHub issues.**

Report them privately using GitHub's [private vulnerability reporting][advisory]
("Report a vulnerability" under the repository's **Security** tab), or by email
to the maintainer listed in [`CODEOWNERS`](.github/CODEOWNERS).

Please include:

- a description of the issue and its impact,
- the affected version(s) and component,
- steps to reproduce, ideally a minimal proof of concept,
- any suggested mitigation.

You can expect an acknowledgement within a few days. We will keep you informed as
we investigate, and we will credit you in the fix's release notes unless you ask
us not to.

## Scope

In scope: the `senescal` CLI (including its command router, setup/normalization
logic, and GitHub integration), the `senescal-vscode` extension, and the files in
this repository.

Out of scope: vulnerabilities in third-party dependencies (report those upstream,
though a heads-up is welcome), and issues that require a already-compromised
machine or an already-leaked credential.

## Handling secrets

Senescal reads tokens from the environment or from a local `.env` file, which is
git-ignored. Never commit real credentials. If you find a secret committed to this
repository, please report it privately so it can be rotated and removed.

[advisory]: https://docs.github.com/en/code-security/security-advisories/guidance-on-reporting-and-writing-information-about-vulnerabilities/privately-reporting-a-security-vulnerability
