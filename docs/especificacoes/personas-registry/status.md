---
feature: "personas-registry"
type: status
title: "Registry unificado de personas e roles — Status"
status: in-progress
owner: "matheusmaiberg"
updated: \"2026-12-14"
created: "2026-07-17"
branch: "worktree-agent-a8ca2cd19c60029ff"
prefix: "AP"
issue: ""
milestone: ""
depends_on: []
required_by: []
aliases: ["personas-registry-status"]
cssclasses: [spec, spec-status]
tags: [spec, status]
---

# Registry unificado de personas e roles — STATUS (estado vivo)

## TL;DR
Spec **scaffoldada e preenchida** (núcleo de 7 arquivos, AP-009..019, 8 TGs, 5 ADRs), continua a numeração EARS de f1 (AP-001..008). **Em implementação:** TG-01 (`lib/roles.mjs`, `resolveRoles`) e TG-02 (schema declarativo) entregues em 2026-07-20 (`82be060`/`0ccdbf4`); `test-author` e `analista` viraram papéis de 1ª classe em 2026-07-30. A TG-04 (override `agents.roles`) não tem evidência em `origin/master`. O milestone #17 fechado (7/7) é a fundação f1 (PR #155), não esta spec. Reconciliado em 2026-12-14.

## Feito ✅

- [x] Verificação in-locu da análise (ROSTER/ACTORS/ROLE_VIEWS/personas.mjs/journal.mjs/
      state.mjs/setup-run-claude.mjs/agent-check-roster.mjs) — análise confirmada 100%
- [x] Scaffold `senescal docs make spec personas-registry --prefix AP` (7 arquivos)
- [x] Preenchimento completo do núcleo (prd/ears/tasks/tests/decisions/context/status)
- [x] `docs check conventions` verde

## Em progresso 🔄

- (nada — spec pronta para handoff)

## Falta ⏳
- [ ] TG-03 — projeções substituem frozen objects · AP-013, AP-015 · afeta prod (3 arquivos)
- [ ] TG-04 — override `agents.roles` no config · AP-011, AP-012 · afeta prod
- [ ] TG-05 — derivar enums + fix-hints · AP-018, AP-019 · afeta prod
- [ ] TG-06 — migrar consumidores + remover frozen literals · AP-010, AP-014 · afeta prod
- [ ] TG-07 — testes de backward-compat + config-only add · AP-011, AP-013, AP-014, AP-017
- [ ] TG-08 — doc (registry + guia "como adicionar papel")

## Bloqueado 🚫
- (nenhum) — a D-01 (schema hand-rolled vs `zod`) foi resolvida na prática pelo schema declarativo da TG-02 (2026-07-20); registrar a decisão em `decisions.md` se ainda não estiver.

## Dependências

- **Depende de (upstream):** nenhuma — f1 (AP-001..008, já shipposado em PR #155) entregou
  a base (`roster.mjs`, modo-leve, 6 personas) que esta spec refactora. `view-layer` é
  independente (camada de apresentação, não de papéis).
- **É dependência de (downstream):** **f2 do agent-pipeline** (test-author precisa entrar
  em `ACTORS`/`allRoles()` — hoje está só no `ROSTER`) e **f3** (quality-gate `kind:'gate'`
  formalizado). f4 ("unificação de workflows") assume esta spec pronta.

## Como retomar (próximo passo concreto)

1. Decisão humana: esta spec vira **feature própria** (D-05) ou fase formal de
   agent-pipeline? Recomendação: feature própria.
2. `senescal github make milestone-from-spec personas-registry --fase 1 --dry-run` para
   gerar o milestone a partir desta spec (parsing puro), ou criar sub-issues direto a
   partir dos TG-01..TG-08 de [tasks.md](tasks.md).
3. Seguir `tasks.md` na ordem (TG-01 não tem dependência); primeiro commit lógico:
   `refactor(lib): add roles.mjs registry unificado`.

## Verificação

Baseline pré-implementação: `cd packages/cli && node --test` verde (suíte atual);
`node packages/cli/bin/senescal.mjs docs check conventions` verde para esta spec.
Snapshot de `agent check roster --json` (baseline p/ backward-compat em TG-07) ainda não
colhido — fazer antes do TG-01.
