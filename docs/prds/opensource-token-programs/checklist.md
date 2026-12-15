# Open-source token/benefit programs — actionable checklist

Companion to [`prd.md`](prd.md). Tick boxes as you go. `[P]` = primary program
source, `[R]` = verified against this repository. Research date **2026-12-13/14**.

Status key: ✅ done in this change set · 🟡 to do · ⛔ blocker.

---

## Phase 0 — Repo readiness (prerequisite for both programs)

- [x] ✅ MIT license present and machine-readable (`LICENSE`, `package.json` → `"license": "MIT"`) [R]
- [x] ✅ English public docs (`README.md`, `README.pt-BR.md` preserved) [R]
- [x] ✅ `CONTRIBUTING.md`, `CODE_OF_CONDUCT.md`, `SECURITY.md`, `SUPPORT.md`, `GOVERNANCE.md` [R]
- [x] ✅ `CHANGELOG.md` (Keep a Changelog) + `ROADMAP.md` [R]
- [x] ✅ Issue forms + PR template + `dependabot.yml` (npm + GitHub Actions) [R]
- [x] ✅ CI: lint + CLI test suite (`.github/workflows/ci.yml`) [R]
- [x] ✅ `package.json` metadata (license, repository, homepage, bugs, keywords) across packages [R]
- [x] ✅ `CITATION.cff`, `.editorconfig` [R]
- [x] ✅ Renamed `prismanage` → `senescal` (one coherent public identity) [R]
- [x] ✅ `pnpm --filter ./packages/cli test` → **1681 passed**; `pnpm -r lint` → clean [R]
- [ ] ⛔ **Make the repository public** (rename to `senescal`, then Settings → General →
      Danger Zone → Change visibility). Required by the OpenAI form; expected by
      Anthropic. [P]
- [x] ✅ Add `CODEOWNERS` naming the maintainer as owner of `/`
- [ ] 🟡 Confirm `SECURITY.md` private reporting is enabled (Settings → Security)
- [ ] 🟡 Cut a tagged release and write the release notes
- [ ] 🟡 Publish `@matheusmaiberg/senescal` to npm and `npm deprecate prismanage` (needs 2FA — human)
- [ ] 🟡 Enable GitHub Discussions (SUPPORT.md points there)

---

## Program A — OpenAI "Codex for Open Source"

**Sources:** program page `https://developers.openai.com/codex/codex-for-oss`;
form `https://openai.com/form/codex-for-oss/`; terms
`https://developers.openai.com/codex/codex-for-oss-terms` [P].

**What you get:** 6 months of ChatGPT Pro (includes Codex); conditional Codex
Security; API credits via the Codex Open Source Fund [P].

### Preconditions
- [ ] ⛔ Repository is **public** (Phase 0) — the form requires a public repo URL [P]
- [ ] 🟡 GitHub **profile** is public [P]
- [ ] 🟡 A **ChatGPT account** exists (and you know the email on it) [P]

### Before submitting (raise O5/O6)
- [ ] 🟡 At least one tagged release exists
- [ ] 🟡 CI has been green for ~4 consecutive weeks
- [ ] 🟡 At least one issue or PR authored by someone else has been triaged
- [x] ✅ `README` has a short "why this matters" paragraph (drafted in prd §6.2)
- [x] ✅ Strong maintenance evidence (460+ merged PRs, 877 commits) [R]

### Submit
1. [ ] Open the form
2. [ ] First name / Last name
3. [ ] Email (must match the ChatGPT account)
4. [ ] GitHub username (profile public)
5. [ ] GitHub repository URL (must be public)
6. [ ] Role radio → **Primary maintainer**
7. [ ] Paste the honest repository description / "why it matters" from prd §6.2
8. [ ] Accept the Program Terms and submit

### After submitting
- [ ] 🟡 Watch the ChatGPT-account email (rolling review) [P]
- [ ] 🟡 If selected: redeem promptly — benefits may expire if not activated [P]
- [ ] 🟡 If API credits/Codex Security: be ready for a separate review and for
      proof of repository ownership [P]
- [ ] 🟡 If declined: keep shipping, re-apply after adoption metrics move

---

## Program B — Anthropic "Claude for Open Source"

**Source:** official page `https://claude.com/contact-sales/claude-for-oss`; terms
`https://www.anthropic.com/claude-for-oss-terms` [P]. Some details are
community-reported and approximate [S].

**What you get:** 6 months of free Claude Ultra (covers Claude web/apps and Claude
Code) [P].

### Pick the criterion you can defend (any one)
- [ ] ⛔ A1 — ≥ 500 dependent repos, **or** ≥ 100 dependent packages, **or**
      ≥ 200,000 combined monthly downloads [P] — Senescal does **not** meet this today
      (~86 npm downloads/month) [R]
- [ ] ⛔ A2 — core contributor to CPython/Rust/Node.js/Apache/CNCF/K8s/Linux/Django/
      Rails "or similar" [P] — not applicable
- [ ] ⚪ A3 — **≥ 100 merged PRs into repos you don't own (last 12 months)** [P] —
      **verify against the maintainer's personal GitHub profile; if true, apply now**.
      (Senescal's 460+ merged PRs are *in this repo* and do not count.)
- [ ] ⛔ A4 — a repo with ≥ 20 unique external contributors (merged PRs, last 12
      months) [P] — not met (repo was private)
- [ ] ⛔ A5 — OpenSSF criticality score ≥ 0.4 [P] — not met
- [ ] 🟡 A8/A9 — "Don't quite fit? apply anyway and tell us about it" / Ecosystem
      Impact Track [P/S] — the realistic route for Senescal

### Before submitting (if going the A8/A9 route)
- [ ] 🟡 Publish `@matheusmaiberg/senescal` to npm so "monthly downloads" can be reported truthfully
- [ ] 🟡 Document at least one downstream/user dependency or integration
- [ ] 🟡 Recruit ≥ 1 external contributor with a merged PR
- [ ] 🟡 Prepare the ecosystem-impact narrative (prd §6.3)
- [ ] 🟡 Have real numbers ready: downloads, repo metrics, last-year contributions [S]

### Submit
1. [ ] Open `https://claude.com/contact-sales/claude-for-oss`
2. [ ] Complete the **GitHub OAuth** verification of contributions [P]
3. [ ] Select the criterion you meet (A3) — or the "don't quite fit" option
4. [ ] Provide download/package metrics and last-year contribution numbers (real) [S]
5. [ ] Paste the ecosystem-impact narrative
6. [ ] Accept the terms and submit

### After submitting
- [ ] 🟡 Watch the account email
- [ ] 🟡 If granted: note the **6-month end date**; a prior paid plan resumes at its
      old rate unless cancelled [P] (the OpenAI grant is 6 months too)
- [ ] 🟡 Plan the post-grant budget

---

## Re-verification (do before every submission)

- [ ] 🟡 Re-read the primary pages — program terms and criteria change ([P])
- [ ] 🟡 Confirm the **repository is public** and the **profile is public**
- [ ] 🟡 Confirm CI is green and a recent release exists
- [ ] 🟡 Confirm no secrets are committed (`git grep` for keys; check `.env` is untracked)
- [ ] 🟡 Update the metric table in prd §2.3 with current numbers (no inflation)

---

## Quick "am I ready?" gate

| Gate | OpenAI | Anthropic |
|---|---|---|
| Public repo + public profile | **required** | expected |
| OSI license (MIT) | ✅ | ✅ |
| Active maintenance (CI, releases, triage) | strong plus (460+ PRs) | strong plus |
| Numeric adoption threshold | none stated | one required **or** "apply anyway" |
| Ready to apply today? | after Phase 0 | only via A3 or "apply anyway" |
