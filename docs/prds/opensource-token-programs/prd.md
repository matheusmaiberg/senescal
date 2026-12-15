# PRD — Applying Senescal to open-source token/benefit programs (OpenAI & Anthropic)

**File:** `docs/prds/opensource-token-programs/prd.md`
**Status:** proposed — awaiting maintainer decision
**Date:** 2026-12-14
**Sibling document:** [`checklist.md`](checklist.md) (actionable per-program checklists)
**Research date:** all program facts below were read on **2026-12-13/14**. Programs
change; re-verify before submitting.

> **Honesty statement (read first).** Both programs target projects with
> *significant use, broad adoption, or clear ecosystem importance*. Senescal today
> (v0.9.0 CLI on npm, a single maintainer, a repository that was **private** until
> this change set, ~86 npm downloads/month) **does not meet any of the hard,
> numeric criteria** — except that it has an unusually long and dense maintenance
> history (460+ merged pull requests) for its size, which is exactly the kind of
> evidence the OpenAI program's discretionary review asks for. This PRD does not
> assume acceptance. It (a) states the gap honestly, (b) defines the readiness work
> that closes the largest gaps, (c) prepares the strongest truthful application,
> and (d) sets measurable targets to reach *before* applying. Selection is the
> vendors' sole decision.

Legend: **[P]** verified on the program's primary page/form · **[S]** secondary/community source, treat as approximate · **[R]** verified against this repository.

---

## 1. Problem statement and why Senescal is a candidate

### 1.1 Problem

Maintaining an open-source developer tool costs money the project does not have:
coding-agent usage to write features, tests and reviews; LLM usage to run the
agent workflows the tool orchestrates; CI minutes; and the time to keep
documentation, specs and community files healthy. Vendor programs exist precisely
to offset that, but they reward demonstrated adoption, so a young project must
earn its way in with readiness work first.

### 1.2 Why Senescal is a plausible candidate

| Attribute | Value | Evidence |
|---|---|---|
| Category | Developer tooling: a deterministic control layer between a developer, their AI coding agents, and GitHub | [R] `README.md`, `packages/cli/` |
| License | **MIT** (OSI-approved — passes the "OSI-approved license" screen in both programs) | [R] `LICENSE`, `package.json` (`"license": "MIT"`) |
| Maturity | Pre-1.0 (`0.9.0` on npm) but substantial: 128 command plugins across 10 domains, a VS Code extension, a CLI test suite of **1681 tests** | [R] `senescal --help`, `packages/cli/test/` |
| Test health | **1681 tests pass**, lint green on a clean checkout; CI added in this change set | [R] `pnpm --filter ./packages/cli test`, `pnpm -r lint` |
| Maintenance history | **460+ merged pull requests**, 877 commits, heavy daily use by the maintainer | [R] `git log` |
| Distribution | The CLI is **already published** on npm (`prismanage` 0.9.0; measured **86 downloads/month, 29/week**) | [R] npm registry |
| Public docs | English README, contributing, security, CoC, governance, roadmap, CI added in this change set | [R] root docs |
| Ecosystem relevance | Deterministic, filesystem-registered command model; GitHub as the single source of truth; framework-agnostic (works with any agent that can run a shell command) | [R] `packages/cli/src/`, `AGENTS.md` |

### 1.3 The honest gap

Both programs are anchored on **adoption**: repository usage, dependent projects,
downloads, or contributions to the wider ecosystem ([P]). Senescal has modest
adoption so far, and its GitHub repository was **private** until this change set
([R] `gh repo view` → `visibility: PRIVATE`), which *disqualifies it from the
OpenAI form outright* (the form requires a public repository URL). Closing the
visibility gap and reporting the real (small) usage honestly is the core of the
plan.

One genuine strength: the **maintenance record**. 460+ merged PRs and 877 commits
across a pre-1.0 project is a concrete, checkable "evidence of active
maintenance" signal — the OpenAI criterion that matters most here.

---

## 2. Goals, non-goals and success metrics

### 2.1 Goals

| ID | Goal |
|---|---|
| G1 | Make Senescal's repository, docs and CI genuinely public-project ready (done in this change set). |
| G2 | Reach threshold-adjacent, *credible* adoption signals so an application is not dismissed on numbers alone. |
| G3 | Submit a truthful, well-evidenced application to **Codex for Open Source** first (discretionary, no numeric floor), then to **Claude for Open Source**. |
| G4 | Have a clear, low-effort answer ready for the operational/reporting asks of both programs. |

### 2.2 Non-goals

- **Not** chasing metrics artificially (no star farms, no fake dependents). Both
  programs screen for fraud and may revoke benefits ([P] OpenAI §6).
- **Not** translating the whole codebase to English. Public-facing docs are English;
  internal comments/docs stay pt-BR by maintainer decision ([R] `AGENTS.md`, `docs/`).
- **Not** promising acceptance. Selection is discretionary; benefits are personal,
  non-transferable and have no cash value ([P] OpenAI §4).
- **Not** doing this in place of shipping the product.

### 2.3 Success metrics

| Metric | Baseline (2026-12-14) | Target before applying |
|---|---|---|
| Repository visibility | private [R] | **public** |
| GitHub stars | 0 [R] | ≥ 25 (directional, **not** a stated threshold) |
| Releases | npm `prismanage` 0.9.0; no git tag obvious [R] | ≥ 1 tagged release + `senescal` published |
| npm downloads | **86/month, 29/week** (`prismanage`) [R] | documented counter for `senescal` |
| External contributors | 0 (repo was private) [R] | ≥ 3 (merged PRs from others) |
| CI | workflow added here | green on Ubuntu for 4 consecutive weeks |
| Public docs | added here | issue/PR templates used by ≥ 1 outside report |
| Dependent repos | 0 | ≥ 1 (or a written "ecosystem impact" narrative) |

> Stars and downloads are shown as directional signals only. The Anthropic page
> uses *dependent repos / dependent packages / monthly downloads / external
> contributors / OpenSSF criticality* ([P]); the OpenAI page uses *repository usage,
> ecosystem importance and evidence of active maintenance* ([P]). Neither states a
> minimum star count.

---

## 3. Eligibility matrix

### 3.1 OpenAI — Codex for Open Source

Primary sources: the application form `https://openai.com/form/codex-for-oss/` and
the program page `https://developers.openai.com/codex/codex-for-oss` ([P]).

| # | Requirement (source) | Senescal today | Status |
|---|---|---|---|
| O1 | Valid **ChatGPT account** ([P] terms §2) | Any account can create one | ✅ meets (to do: create/verify) |
| O2 | **Public GitHub profile** ([P] form field) | Profile can be public | 🟡 to do |
| O3 | **Public GitHub repository URL** ([P] form field) | Repository was **private** [R] | ⛔ **blocker** — fixed in this change set (rename + publish) |
| O4 | Applicant is a **primary or core maintainer** ([P] form field) | Sole maintainer [R] | ✅ meets |
| O5 | Repository **usage / ecosystem importance** ([P]) | ~86 npm downloads/month [R] | 🟡 modest, not zero |
| O6 | **Evidence of active maintenance** — PR review, issue triage, releases ([P]) | 460+ merged PRs, 877 commits, dense history [R] | ✅ strong |
| O7 | "If your project doesn't fit but plays an important role, apply anyway and explain why" ([P]) | Can submit a narrative | 🟡 the realistic path |
| O8 | Accurate info + possible identity/repository verification ([P] terms §2–§3) | Can provide | ✅ meets |
| O9 | Program capacity / OpenAI discretion ([P] terms §3) | Outside our control | ⚪ n/a |

**Verdict:** apply once O3 is cleared (this change set). O1/O4/O6/O8 are satisfied —
O6 is genuinely strong; O5–O7 are addressed by the "explain why it matters"
narrative and by shipping adoption signals first.

### 3.2 Anthropic — Claude for Open Source

Primary source: `https://claude.com/contact-sales/claude-for-oss` ([P]). Eligibility
(any **one** row qualifies):

| # | Requirement (source) | Senescal today | Status |
|---|---|---|---|
| A1 | **Maintainer/library author:** ≥ 500 dependent repos, **or** ≥ 100 dependent packages, **or** ≥ 200,000 combined monthly downloads across registries ([P]) | 0 dependents; ~86 downloads/month [R] | ❌ does not meet |
| A2 | **Core contributor** to a recognized foundation/language project (CPython, Rust, Node.js TSC, Apache PMC, CNCF, Kubernetes, Linux kernel, Django, Rails, or similar) ([P]) | No [R] | ❌ does not meet |
| A3 | **Active contributor:** ≥ 100 merged PRs into repos you do not own in the last 12 months ([P]) | Unknown for the maintainer's personal GitHub; senescal's 460+ PRs are **in this repo**, so they do not count | ⚪ **to verify (personal)** |
| A4 | **Community builder:** a repo with ≥ 20 unique external contributors (merged PRs, last 12 months) ([P]) | 0 external contributors (repo was private) [R] | ❌ does not meet |
| A5 | **Critical infrastructure:** a maintained repo with **OpenSSF criticality ≥ 0.4** ([P]) | Not on the OpenSSF radar [R] | ❌ does not meet |
| A6 | OSI-approved license ([S] community summary) | **MIT** [R] | ✅ meets |
| A7 | Established GitHub account; OAuth can read contributions ([P] form flow) | Account exists; OAuth flow public | ✅ meets |
| A8 | "Don't quite fit? Apply anyway and tell us about it." ([P]) | Can submit a narrative | 🟡 the realistic path |
| A9 | "Ecosystem Impact Track" for projects that matter without hitting benchmarks ([S]) | Could argue a deterministic agent/GitHub control layer for solo devs | 🟡 to prepare |
| A10 | Star count no longer counts; ecosystem impact + real contributions do (as of ~2026-07) ([S]) | Informational | ⚪ n/a |

**Verdict:** do **not** apply to Anthropic yet on the numbers. Either (a) A3 is true
for the maintainer's personal profile — then apply now — or (b) pursue A1 by
publishing `@matheusmaiberg/senescal` to npm and building dependents/downloads, then apply via the
"don't quite fit" / Ecosystem Impact route.

### 3.3 What actually blocks us (ranked)

1. **Repository was private** — hard blocker for OpenAI; disqualifying in spirit for Anthropic. **Fixed here.** [R]
2. **No git-tagged release under the new name; modest downloads; no dependents** — the core Anthropic axes. [R]
3. **No external contributors yet** — weakens both "active maintenance" and "community" reads (though PR count is strong). [R]
4. **Docs majority pt-BR** — mitigated: public docs are now English. [R]
5. **Single maintainer** — acceptable to both (they explicitly invite core maintainers), but adoption still has to be real. [P]

---

## 4. What Senescal gains and how the granted tokens/credits would be used

Both programs hand out *access*, not cash: OpenAI grants **6 months of ChatGPT Pro
(which includes Codex), conditional Codex Security, and API credits** via the Codex
Open Source Fund ([P]); Anthropic grants **6 months of free Claude Ultra** ([P]).
That maps directly onto Senescal's real development and maintenance workload.

| Program benefit | Concrete Senescal use | Where in the code |
|---|---|---|
| **Claude Ultra** (Claude Code/web) | Day-to-day coding, writing/repairing the CLI test suite, refactors, review, docs, triaging issues | whole repo; largest payoff in `packages/cli/test/`, `packages/cli/src/` |
| **Codex (ChatGPT Pro)** | Same, on the OpenAI side; power **GitHub PR review and maintainer automation** | `.github/`, `packages/cli/src/github/` |
| **OpenAI API credits** (Codex Open Source Fund) | Automate PR review, release workflows, changelog generation, test triage in CI | `.github/workflows/`, `packages/cli/src/release/` |
| **Codex Security** (conditional) | Deeper security review of the GitHub/token-handling paths and the `.env`-handling code | `packages/cli/src/lib/tokens.mjs`, `packages/cli/src/setup/check/` |
| **Either LLM** | Run and expand the agent pipeline the CLI orchestrates: issue-playbooks, dependency-ordered queues, PR review, release planning | `packages/cli/templates/claude/`, `packages/cli/src/agent/` |

**Why this is real, not decorative.** Senescal is a large, actively maintained
codebase (877 commits, 460+ PRs, 128 command plugins) built and maintained by one
person. Coding-agent access is not a nicety here — it is the difference between
shipping features and drowning in the test/review/CI load. The tool also *is* an
agent orchestrator, so the same access directly exercises the product's own
workflows. Unlike the maintainer's non-public media work, Senescal is a pure
developer tool: its value is the deterministic pipeline, and it already treats
GitHub as the single source of truth.

---

## 5. Technical readiness: what this change set already did

The following directly support an application and are **done** (see
[`checklist.md`](checklist.md) for the per-program view):

| Artefact | Purpose for the application |
|---|---|
| `README.md` (English) + `README.pt-BR.md` preserved | A stranger and a reviewer can understand the project in English |
| `CONTRIBUTING.md` | Proves a real contribution path (setup, tests, commit/PR flow, what not to commit) |
| `CODE_OF_CONDUCT.md` (Contributor Covenant 2.1) | Community health signal explicitly named as useful by reviewers ([S]) |
| `SECURITY.md` | "Evidence of active maintenance"; defines the private-disclosure path |
| `SUPPORT.md`, `GOVERNANCE.md` | Who maintains, how to get help, how to become a maintainer |
| `CHANGELOG.md` (Keep a Changelog) + `ROADMAP.md` | Release discipline and direction |
| `.github/ISSUE_TEMPLATE/*`, `pull_request_template.md` | Lower the barrier for the first external report/PR |
| `.github/dependabot.yml` | Dependency hygiene (npm + GitHub Actions, weekly) |
| `.github/workflows/ci.yml` | **CI green** + lint — "active maintenance" evidence |
| `.github/CODEOWNERS` | Clear ownership/verification signal |
| `package.json` metadata (license, repository, homepage, bugs, keywords) | Machine-readable license + installable package |
| `CITATION.cff`, `.editorconfig` | Citation + consistent contributions |
| `LICENSE` (MIT) | OSI-approved — satisfies A6 and OpenAI's license screen |
| Rename `prismanage` → `senescal` | One coherent public identity before the repo opens |
| Local verification | `pnpm --filter ./packages/cli test` → **1681 passed**; `pnpm -r lint` → clean; `pnpm install --frozen-lockfile` → ok [R] |

**Not done (needs a human/production step):** publish `@matheusmaiberg/senescal` to npm and
deprecate `prismanage`; cut a git-tagged release; recruit the first external
contributors.

---

## 6. Application playbook

### 6.1 Order and timing

1. **OpenAI first.** Discretionary, no numeric threshold, and explicitly invites
   "apply anyway" narratives ([P]). Rolling review; decisions by email ([P]).
2. **Anthropic second.** Only after either verifying A3 (personal 100+ merged PRs)
   or accumulating downloads/dependents. Also rolling; community reports a large
   but finite cap (~10k beneficiaries) ([S]).
3. **No hard deadline** exists for either program ([P] rolling review). The real
   deadline is *before adoption momentum fades*: apply within ~1 quarter of going
   public.

### 6.2 Codex for Open Source — form fields and paste-ready answers

The form asks for: **First name, Last name, Email** (the ChatGPT account's email),
**GitHub username** (profile must be public), **GitHub repository URL** (repository
must be public), and a **role** radio (*Primary maintainer* / *Core maintainer*)
([P]). Fill the role as **Primary maintainer**.

Suggested repository description / "why it matters" (adapt; keep it truthful):

> Senescal is the control layer between a developer, their AI coding agents, and
> GitHub. It is a deterministic CLI pipeline — 128 commands across 10 domains —
> that hands agents the project context they need, isolates concurrent sessions in
> their own worktrees, gates every change behind declared checks, and drives the
> whole GitHub workflow (issue → branch → PR → milestone → release) from a single
> command. It is MIT-licensed, runs locally, and makes no model calls of its own.
> I am the sole maintainer; the project has 460+ merged pull requests and is in
> daily use. I am applying to cover the inference and coding-agent costs of growing
> it into a general, well-tested tool and to power PR review and release automation.

If asked "repository usage / importance":

> Early-stage and not yet widely depended on (~86 npm downloads/month). Its
> importance is the category it serves: a reproducible, auditable, deterministic
> agent-and-GitHub pipeline for solo developers and small teams, where today's
> tooling is either ad-hoc scripts or heavyweight platforms. The command model is
> filesystem-registered and framework-agnostic, so others can extend it rather than
> each person rebuilding the same orchestration.

### 6.3 Claude for Open Source — flow and answers

The official page is `https://claude.com/contact-sales/claude-for-oss`; the form
verifies contributions through **GitHub OAuth** ([P]). The application should
select the criterion you actually meet (or use the "don't quite fit" option) and
provide specifics: **download numbers, repo/package metrics, contributions in the
last year** ([S]).

Ready answers for the specific asks:

- **"Which criterion?"** → *"Don't quite fit"* / Ecosystem Impact (until A1/A4 is met).
- **Download/repo metrics** → report the real numbers (`prismanage` ~86/month before
  the rename; `senescal` counter after publishing) — never inflate.
- **Last-year contributions** → list merged PRs to *other* projects from the
  maintainer's personal profile if any (this is A3 and could qualify outright).
- **Ecosystem-impact narrative** →
  > Senescal serves a group standard tooling underserves: solo developers and small
  > teams who run multiple AI coding agents and need deterministic orchestration, not
  > another chatbot. It is MIT-licensed, runs locally, and treats GitHub as the single
  > source of truth. Its command model is an extension surface (`<domain> <action>
  > <subcommand>`, registered by file), so the value compounds for the category rather
  > than one repository.

### 6.4 Links (bookmark these)

- OpenAI info: https://developers.openai.com/codex/codex-for-oss
- OpenAI application: https://openai.com/form/codex-for-oss/
- OpenAI program terms: https://developers.openai.com/codex/codex-for-oss-terms
- Anthropic program: https://claude.com/contact-sales/claude-for-oss
- Anthropic program terms: https://www.anthropic.com/claude-for-oss-terms

---

## 7. Operational and reporting requirements

| Requirement (source) | What it means for Senescal |
|---|---|
| Benefits are **personal, non-transferable, no cash value**, may expire if not redeemed ([P] OpenAI §4) | Assign to the maintainer's own account; redeem promptly |
| **API credits / Codex Security** may need separate review and extra checks ([P] OpenAI §5) | Expect a second step; be ready to prove repository control/ownership |
| Program terms may change; OpenAI may pause/limit/revoke at any time ([P] OpenAI §8, §6) | Do not build a hard dependency on free credits; keep the local/free path working |
| Applications must be **accurate**; OpenAI may verify identity, affiliation and maintainer status ([P] OpenAI §2–§3) | Keep `GOVERNANCE.md`/`CODEOWNERS` ownership clear; keep the repo public |
| Anthropic grant **ends after 6 months**; a prior paid plan resumes at its old rate unless cancelled ([P]) | Plan a post-grant budget |
| Anthropic asks for **download/repo metrics and last-year contributions**, verified via GitHub OAuth ([P]) | Publish metrics honestly; keep contribution history public |
| Both programs implicitly expect **continued active maintenance** ([P]) | Keep CI green, cut releases, respond to issues, update `CHANGELOG.md` |

Reporting cadence to maintain internally: a short note per release in
`CHANGELOG.md`, and a quarterly check of the readiness metrics in §2.3.

---

## 8. Risks and mitigations

| # | Risk | S | P | S·P | Mitigation |
|---|---|---|---|---|---|
| R1 | **Repository was private** → disqualified from the OpenAI form; undermines "public project" | 5 | 5 | 25 | Made public in this change set; treat as prerequisite, not optional |
| R2 | **Low adoption numbers** → dismissed by both programs | 4 | 4 | 16 | Publish `@matheusmaiberg/senescal`; ship a tagged release; recruit ≥ 3 external contributors; apply via the "explain why it matters" narrative |
| R3 | **Docs mostly pt-BR** → reviewers cannot assess quickly | 3 | 3 | 9 | Public docs now English (`README`, `CONTRIBUTING`, `SECURITY`); keep pt-BR internally |
| R4 | **Solo maintainer** → "community" reads thin despite PR volume | 3 | 4 | 12 | Both programs explicitly invite core maintainers; `CODEOWNERS`, issue templates, stated path to co-maintainership (`GOVERNANCE.md`) |
| R5 | **A3 unverified** (personal merged PRs to repos you don't own) | 2 | 3 | 6 | Verify against the maintainer's personal GitHub profile before the Anthropic application |
| R6 | **Program rules change / benefits revoked / cap reached** | 3 | 3 | 9 | Keep the free/local path production-ready; do not depend on credits |
| R7 | **Perceived metric-gaming** → reputational risk and possible revocation | 4 | 2 | 8 | Never inflate; report real (possibly small) numbers; no star/dependency farming |
| R8 | **`npm deprecate prismanage` / publish needs 2FA** → a human step | 2 | 4 | 8 | Keep it on the maintainer's checklist; do not automate credential-bearing steps |

---

## 9. References (all read 2026-12-13/14)

**Primary**
1. OpenAI — *Codex for Open Source* (program page): https://developers.openai.com/codex/codex-for-oss
2. OpenAI — *Codex for Open Source* (application form): https://openai.com/form/codex-for-oss/
3. OpenAI — *Codex for Open Source Program Terms*: https://developers.openai.com/codex/codex-for-oss-terms
4. Anthropic — *Claude for Open Source* (program page + eligibility): https://claude.com/contact-sales/claude-for-oss
5. Anthropic — *Claude for OSS Terms and Conditions*: https://www.anthropic.com/claude-for-oss-terms

**Secondary / community (treat as approximate)**
6. GitHub issue search showing "Claude for Open Source" in the wild, incl. the OAuth flow and the phrase "Ecosystem Impact Track": https://github.com/search?q=%22Claude+for+Open+Source%22&type=issues
7. Community issue citing the Anthropic criteria list: https://github.com/rinu7/rinuedit-tools/issues/1
8. Anthropic — *Claude for Startups* (adjacent, later-stage track; announced 2026-10-06): https://claude.com/programs/startups

**Repository evidence**
9. `LICENSE`, `package.json` (`"license": "MIT"`), `README.md`, `README.pt-BR.md`, `AGENTS.md`, `.github/workflows/ci.yml`
10. Local runs on 2026-12-14: `pnpm --filter ./packages/cli test` → **1681 passed**; `pnpm -r lint` → clean; `pnpm install --frozen-lockfile` → ok
11. npm registry: `prismanage` **86 downloads/month, 29/week**; `gh repo view matheusmaiberg/prismanage.ai` → `visibility: PRIVATE` (before this change set)

---

## 10. Decisions and open questions

| # | Decision | Rationale |
|---|---|---|
| D1 | Apply to OpenAI first | Discretionary criteria, explicit "apply anyway"; no numeric threshold; strong maintenance record |
| D2 | Make the repo public (as `senescal`) before any application | Hard blocker for the OpenAI form; expected by Anthropic |
| D3 | Keep code comments/internal docs in pt-BR | Maintainer decision; public docs are English instead |
| D4 | Write the PRD in English | It is an external-facing document |
| D5 | Do not inflate any metric | Fraud screening and integrity ([P] OpenAI §6) |

**Open questions (need the human):**
1. Is the maintainer's **personal** GitHub account eligible under A3 (≥ 100 merged
   PRs into repos they don't own in the last 12 months)? If yes, the Anthropic
   timeline shortens dramatically.
2. Who is the public contact for the Code of Conduct / support (a real email)?
3. Is publishing `@matheusmaiberg/senescal` to npm (and deprecating `prismanage`) approved?
4. Confirm the ChatGPT-account email to use for the OpenAI form.
