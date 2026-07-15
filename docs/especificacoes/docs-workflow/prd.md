---
feature: "docs-workflow"
type: prd
title: "Docs Workflow — PRD"
status: draft
owner: "Matheus Maiberg"
updated: "2026-07-15"
created: "2026-07-15"
scope: "packages/cli/src/docs/, packages/cli/src/agent/sync/, packages/cli/src/github/sync/, packages/cli/hooks/, .github/workflows/"
aliases: ["docs-workflow-prd"]
cssclasses: [spec, spec-prd]
tags: [spec, prd]
---

# PRD — Docs Workflow Automation

## 1. Problema e contexto

As specs de documentação do projeto (`docs/especificacoes/<feature>/`) são o contrato vivo entre agentes, orquestrador e GitHub. Hoje os plugins `docs check conventions` e `docs check prds` existem e funcionam isoladamente, mas:

- `conventions` roda no `pre-commit` com `try/catch` que engole falhas.
- `prds` só roda manualmente.
- Specs nascem fora do fluxo de agente, muitas vezes via copy-paste do template com placeholders vazios.
- Não há ligação entre `depends_on`/`required_by` das specs e dependências nativas do GitHub.
- O merge de código não revalida a integridade da documentação.

Isso faz com que a documentação fique obsoleta, incompleta ou inconsistente com o código.

## 2. Objetivos e não-objetivos

**Objetivos:**
- Tornar docs checks gates reais no ciclo de vida local (pre-commit/pre-push) e remoto (CI/PR).
- Fazer specs nascerem no momento correto: `prismanage agent sync start`.
- Integrar specs ↔ GitHub (issue/milestone/dependências) de forma determinística.
- Garantir que merge só aconteça com docs íntegras.
- Reduzir acoplamento: parsers de frontmatter, spec-reader e hooks devem ser componentes separados.

**Não-objetivos (⛔):**
- Substituir o Obsidian/vault como interface humana de edição.
- Tornar docs obrigatórias para hotfixes de uma linha.
- Implementar um parser YAML completo do zero — usaremos biblioteca existente.

## 3. Estado atual (factual, com base no código)

- `packages/cli/src/docs/check/conventions.mjs`: valida estrutura de specs e frontmatter; `severity: warn`; `when: ['manual', 'pre-commit']`.
- `packages/cli/src/docs/check/prds.mjs`: painel de PRDs; `severity: warn`; `when: ['manual']`.
- `packages/cli/src/docs/make/spec.mjs`: scaffolda spec a partir de templates; não é invocado por nenhum outro comando.
- `packages/cli/src/agent/sync/start.mjs` e `finish.mjs`: não tocam em docs.
- `packages/cli/src/github/sync/done.mjs`: valida PR/build, mas não docs.
- `packages/cli/hooks/pre-commit.cjs`: roda `docs check conventions` dentro de `try/catch`.
- `.prismanage/config.json`: bloco `specs` é fonte única de root/anchor/required_files/status_enum/stale_days.

## 4. Solução proposta

Workflow em 5 fases:

1. **Gating local**: pre-commit bloqueia em `error` (valores inválidos de frontmatter); pre-push educa com painel de PRDs.
2. **Spec bootstrap**: `agent sync start` ganha `--feature <slug>` e scaffolda a spec preenchida, ou reusa existente.
3. **Integração specs ↔ GitHub**: `status.md` ganha `issue`/`milestone`; `issues-from-spec` escreve números de volta; `sync pr` inclui checklist da spec no body.
4. **Gates de merge**: `agent sync finish` e `github sync done` revalidam docs.
5. **CI e auditoria**: GitHub Actions gate em PRs e auditoria semanal de stale/links.

Arquiteturalmente, separar:
- `lib/frontmatter.mjs` (parser único)
- `lib/spec-reader.mjs` (abstração sobre `docs/especificacoes/<feature>/`)
- `lib/spec-to-pr.mjs` (gerador de body/checklist de PR)
- Hooks como orquestradores puros que chamam plugins via CLI.

## 5. Requisitos

- Frontmatter inválido (`branch=master`, `owner=""`, `prefix=""`, status fora do enum) deve ser `error`.
- Pre-commit deve reportar erros de docs no relatório final de falhas.
- Pre-push deve rodar `docs check prds` sem bloquear, mas alertar stale/links.
- `agent sync start --feature <slug>` deve criar ou reusar spec; abortar se metadados estiverem corrompidos.
- `github sync pr` deve incluir checklist da spec no body do PR.
- `github sync done` só deve mergear se checks de docs estiverem verdes.
- CI deve falhar em `docs check conventions` com `error`.
- Parser de frontmatter deve ser único e determinístico.
- Integração GitHub Project deve ser opcional (degradação graciosa).

## 6. Decisões pendentes (💬)

- DOC-D01: `owner` no `status.md` deve continuar sendo nome de exibição ou separar em `owner` + `assignee` (login GitHub)?
- DOC-D02: Staleness de 60 dias é adequado ou precisamos de `status: archived`/`evergreen`?
- DOC-D03: Checks de merge devem ser locais (worktree) ou confiar exclusivamente em CI obrigatório?

## 7. Fases de entrega

**Fase 1 — Gating local**: severidade diferenciada, pre-commit/report, pre-push warn.
**Fase 2 — Spec bootstrap**: `--feature` em `agent sync start`, defaults seguros.
**Fase 3 — Integração GitHub**: issue/milestone no frontmatter, checklist de PR, dependências nativas.
**Fase 4 — Desacoplamento**: `lib/frontmatter.mjs`, `lib/spec-reader.mjs`, `lib/spec-to-pr.mjs`.
**Fase 5 — CI/Auditoria**: `.github/workflows/docs-gate.yml`, `.github/workflows/docs-audit.yml`.

## 8. Riscos e mitigações

| Risco | Prob. | Impacto | Mitigação |
|---|---|---|---|
| Pre-commit pesado atrasa commits | média | médio | Apenas gates rápidos no pre-commit; build fora do hook. |
| Specs abortadas viram lixo em `docs/` | alta | médio | Modo `draft` + cleanup opcional em finish. |
| Renomear feature quebra wikilinks inbound | alta | médio | `depends_on`/`required_by` viram lista YAML; wikilinks são view. |
| `gh` indisponível em CI faz checks falharem | média | alto | Separar checks locais e remotos; GitHub Project opcional. |
| Merge bloqueado por doc desatualizada gera fricção | média | médio | Começar como warn, elevar para error após 30 dias. |

---
**Relacionados:** [ears.md](ears.md) · [tasks.md](tasks.md) · [status.md](status.md) · [decisions.md](decisions.md) · [context.md](context.md)
