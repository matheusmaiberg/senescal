---
feature: "json-to-text-output"
type: status
title: "Json To Text Output — Status"
status: draft  # draft | not-started | in-progress | blocked | shipped | done
owner: "Matheus Maiberg"     # quem decide o que está bloqueado por decisão de negócio
updated: \"2026-12-14" # YYYY-MM-DD (última edição)
created: "2026-07-04" # YYYY-MM-DD (não muda)
branch: "refactor/json-to-text-output"   # branch de trabalho
prefix: "JTT"   # prefixo EARS
depends_on: []       # wikilinks BASENAME: ["[[payments-production]]"]
required_by: []      # idem — quem espera por esta feature
aliases: ["json-to-text-output-status"]
cssclasses: [spec, spec-status]
tags: [spec, status]
---

# Json To Text Output — STATUS (estado vivo)

## TL;DR
Spec/PRD **redigido** (draft), pronto para revisão. O épico remove o `--json`
global e o substitui por um contrato de texto compacto e estável (molde: piloto
`list`). Descoberta-chave da investigação: o rip-out é **centralizado** (~3
pontos de emissão no bin + 1 helper novo), não 79 edições — a maioria dos "79"
é falso positivo (`gh/wrangler --json`, `package.json`, `api-json`). Nada
implementado ainda. **D-01..D-04 fechadas pelo dono (2026-07-06)** — TG-01 desbloqueada.
**Reconciliado em 2026-12-14:** `_engine/render.mjs` e `PRISMANAGE_NO_TIMING` ausentes em `origin/master` — `draft` mantido, nada implementado. A seção "Em progresso" dizia "próximo: fechar D-01..D-04", mas as decisões já foram fechadas em 2026-07-06; texto corrigido abaixo.

## Feito ✅
- [x] Investigação do código (emissão, parser de flags, consumidores, piloto).
- [x] Spec scaffoldada via `senescal docs make spec json-to-text-output` e
      preenchida (prd/ears/tasks/tests/decisions/context/status).

## Em progresso 🔄
- [~] Revisão do PRD pelo dono/orquestrador · D-01..D-04 já fechadas (2026-07-06) — próximo: implementar a TG-01 (`_engine/render.mjs`).

## Falta ⏳
- [ ] Fase 1 (TG-01..04) — `render.mjs` + contrato + logs→stderr · additivo.
- [ ] Fase 2/2b (TG-05..08) — github + consumidores · additivo.
- [ ] Fase 3 (TG-09) — demais domínios · additivo.
- [ ] Fase 4 (TG-10..12) — `--json` no-op + prompts + guia · afeta comportamento.
- [ ] Fase 5 (TG-13) — remoção dura · afeta comportamento.

## Bloqueado 🚫
- ✅ (nada bloqueado) — TG-01 aguardava **D-01** e **D-04**, ambas fechadas em 2026-07-06 (D-01=`OK/WARN/ERR`, D-04=`· `).

## Dependências
- **Depende de (upstream):** piloto `list` (já mergeado, commit `4625b95`).
- **É dependência de (downstream):** economia de tokens nos prompts de IA e nos
  workflows; simplificação dos hooks/consumidores.

## Como retomar (próximo passo concreto)
1. Abrir a branch de trabalho e implementar a TG-01 (`_engine/render.mjs`), com snapshots de contrato usando `PRISMANAGE_NO_TIMING=1`.
2. Seguir as fases do `prd.md` (TG-02..TG-13).

## Verificação
- Nada implementado. Baseline: `node --test packages/cli/test/` verde no master.
