---
feature: "json-to-text-output"
type: tasks
title: "Json To Text Output — Tasks"
status: draft        # draft | not-started | in-progress | blocked | shipped | done
updated: "2026-07-04" # YYYY-MM-DD (última edição)
created: "2026-07-04" # YYYY-MM-DD (não muda)
prefix: "JTT"   # prefixo EARS, ex.: BE | PAY | ADM
aliases: ["json-to-text-output-tasks"]
cssclasses: [spec, spec-tasks]
tags: [spec, tasks]
---
# Tasks — Json To Text Output

**Referências:** [prd.md](prd.md) · [ears.md](ears.md) · [status.md](status.md)

## Modelo de execução — waves por grupo de tarefa

Cada **TG** passa por 3 waves antes do próximo começar:
1. **Wave 1 — Teste:** escreve os testes a partir do EARS; devem falhar.
2. **Wave 2 — Implementação:** implementa, roda `node --test` até verde.
3. **Wave 3 — Revisão:** revisa o diff do grupo; corrige e re-roda.

> **Commits semânticos graduais:** um commit por TG após a Wave 3 passar.
> Atualize o [status.md](status.md) a cada TG. **Uma sessão por working dir**
> (ver MEMORY: múltiplas sessões colidem).

### Legenda de status
`[ ]` pendente · `[~]` em progresso · `[x]` concluído · `[!]` bloqueado

---

## Pré-requisitos / correções de spec
- [ ] Fechar **D-01** (tokens `OK/AVISO/ERRO`) e **D-04** (prefixo `· `) antes da TG-01 — travam o formato.
- [ ] Confirmar com o dono a estratégia de release para **D-03** (Fase 5 em minor vs major).

---

## FASE 1 — Helper central + contrato (additivo; `--json` intacto)

### TG-01 — `_engine/render.mjs` + contrato de comando único  ·  EARS: JTT-001..008, JTT-030
**Arquivos:** `packages/cli/src/_engine/render.mjs` (novo), `packages/cli/bin/prismanage.mjs`
- [ ] **Test:** snapshot do contrato para casos OK / AVISO / ERRO / dry-run / com `details`/`fix_hint`/`open_questions`/`next_command`/extras escalares (`pr_number`, `signal.isMain`). Usar `PRISMANAGE_NO_TIMING=1`.
- [ ] **Impl:** `renderResult(result, { tty, timing })` puro (string-building). Substituir o ramo `:318-359` do bin (JSON + human) por `renderResult`. Mapear `ok/warn/error → OK/AVISO/ERRO`. Achatar extras escalares em `· chave: valor`.
- [ ] **Review:** nenhum `JSON.stringify` de envelope resta no dispatch domain-first; ANSI só em TTY.

### TG-02 — Logs de progresso para stderr  ·  EARS: JTT-010, JTT-011
**Arquivos:** `packages/cli/src/_engine/context.mjs`
- [ ] **Test:** ao rodar um plugin que chama `log.info`, `stdout` contém só o contrato; `stderr` contém o `[INFO ]`.
- [ ] **Impl:** `makeLogger` escreve em `process.stderr` (via `console.error`/`process.stderr.write`); remover o gating por `jsonMode` (logs sempre em stderr, canal separado).
- [ ] **Review:** nenhum `log.*` cai em stdout; comportamento de cores em stderr preservado.

### TG-03 — `renderCheck` (orquestrador) + `renderStatus`  ·  EARS: JTT-020, JTT-021, JTT-030
**Arquivos:** `packages/cli/src/_engine/render.mjs`, `packages/cli/bin/prismanage.mjs`
- [ ] **Test:** snapshot de `check <domain>` (cabeçalho agregado `n ok, m aviso, k erro` + 1 bloco por sub-check) e de `status`.
- [ ] **Impl:** `renderCheck`/`renderStatus`; substituir os ramos `:256-282` e `:208-239` do bin. Reusar a lógica de rótulos do `status` atual.
- [ ] **Review:** ordem determinística; `getStatus`/orquestrador seguem retornando objeto estruturado (JTT-031).

### TG-04 — Determinismo (`PRISMANAGE_NO_TIMING`)  ·  EARS: JTT-013, JTT-014
**Arquivos:** `packages/cli/src/_engine/render.mjs`
- [ ] **Test:** com a env setada, 2 execuções ⇒ bytes idênticos.
- [ ] **Impl:** omitir `(<ms>ms)` quando `process.env.PRISMANAGE_NO_TIMING`.
- [ ] **Review:** timing só no fim da 1ª linha.

---

## FASE 2 — Domínio `github` + seus consumidores

### TG-05 — `github` adota o helper + extras parseáveis  ·  EARS: JTT-007
**Arquivos:** `packages/cli/src/github/**` (só onde há extras: `pr_number`, `branch`, `issue_number`)
- [ ] **Test:** snapshot de `github sync pr`/`sync done`/`sync start` (foco: URL de PR e números aparecem como detalhe/`chave: valor` parseável por regex `\/pull\/(\d+)`).
- [ ] **Impl:** garantir que extras estruturados desses plugins cheguem ao render como escalares (ou detail lines já no formato). Nenhuma mudança de comportamento além da renderização.
- [ ] **Review:** o regex dos consumidores ainda casa.

### TG-06 — Migrar `prismanage-task.mjs` para import direto  ·  EARS: JTT-050, JTT-031
**Arquivos:** `packages/cli/templates/claude/workflows/prismanage-task.mjs`
- [ ] **Test:** o workflow lê `ok`/`branch`/`issue_number`/`pr_number` do objeto retornado por `runPlugin`, sem `JSON.parse` de stdout.
- [ ] **Impl:** substituir `sh(node … --json) + safeJsonParse` por `import { runPlugin }` (ou helper programático fino) → objeto estruturado.
- [ ] **Review:** remover o `throw "output não-JSON"`; `plan-milestone.mjs`/`implement-milestone-issues.mjs` idem (tirar `--json`).

### TG-07 — Migrar reviews do `pre-push.cjs` para import direto  ·  EARS: JTT-050
**Arquivos:** `packages/cli/hooks/pre-push.cjs`
- [ ] **Test:** `runPrePushPlugins`/`showReviews` obtêm `results[0]` via import (como já fazem para `listPlugins`), sem `spawnSync(--json)+JSON.parse`.
- [ ] **Impl:** trocar as duas chamadas `… --json` (`:203`, `:229`) por import de `runPlugin`.
- [ ] **Review:** best-effort mantido (nunca bloqueia push).

---

## FASE 2b — `agent check session` + guard hooks

### TG-08 — Guard hooks para import direto (`signals`)  ·  EARS: JTT-050, JTT-007
**Arquivos:** `packages/cli/templates/claude/hooks/pretool-guard.mjs`, `session-guard.mjs`
- [ ] **Test:** o hook lê `results[0].signals.isMain`/`.dirty` do objeto de `runPlugin('agent','check','session', ['--fast'])`, sem `--json`/`JSON.parse`.
- [ ] **Impl:** substituir `spawnSync(prismanage … --json)` por import direto do engine (relativo ao dir vendorizado, como `pre-push` faz).
- [ ] **Review:** fail-open preservado (degrade→permite); `signal.*` também sai como detalhe parseável no texto (fallback).

---

## FASE 3 — Demais domínios

### TG-09 — content / build / docs / setup / release / wrangler / functions / tools  ·  EARS: JTT-001..008
**Arquivos:** `packages/cli/src/**` (auditoria por domínio) + `src/build/run/{full,cloudflare}.mjs`
- [ ] **Test:** um snapshot de contrato por domínio (pelo menos um comando representativo).
- [ ] **Impl:** como a render é central, a maioria é grátis. Auditar cada domínio por (a) extras estruturados que só faziam sentido em JSON, (b) plugins que threadam `jsonMode` (`build/run/full`, `build/run/cloudflare`) — simplificar já que logs vão para stderr.
- [ ] **Review:** `_templates/{run,check}.mjs` atualizados (exemplos sem `--json`).

---

## FASE 4 — Depreciar `--json` + prompts + guia

### TG-10 — `--json` no-op + aviso stderr  ·  EARS: JTT-041, JTT-042
**Arquivos:** `packages/cli/bin/prismanage.mjs`
- [ ] **Test:** `… --json` imprime o **texto** em stdout + aviso de descontinuação em stderr; exit code inalterado; não é "flag desconhecida".
- [ ] **Impl:** bin ignora `flags.json` e sempre renderiza texto; aviso único em stderr.
- [ ] **Review:** parser (`args.mjs`) ainda aceita a flag (sem crash).

### TG-11 — Limpar prompts e workflows  ·  EARS: JTT-051
**Arquivos:** `templates/claude/skills/prismanage.md`, `commands/prismanage.md`, `agents/{prismanage-orchestrator,github-implementor,pr-reviewer}.md`, `workflows/*.mjs`
- [ ] **Test:** grep por `--json` nesses arquivos = 0 (exceto `gh --json`/`wrangler --json`).
- [ ] **Impl:** remover instruções de `--json`; alinhar com a mensagem de `commands/prismanage.md` (já correta).
- [ ] **Review:** nenhuma referência órfã a `schema_version`/envelope.

### TG-12 — Guia de migração + re-materialização  ·  EARS: JTT-052
**Arquivos:** `docs/especificacoes/json-to-text-output/` + nota no changelog
- [ ] **Test:** rodar `prismanage setup run claude` num repo consumidor regenera os prompts sem `--json`.
- [ ] **Impl:** guia curto: "scripts que faziam `JSON.parse` do prismanage → importar `runPlugin`; IA → ler o texto". Repos consumidores (fimdatrilha) re-materializam.
- [ ] **Review:** guia lista os arquivos consumidores conhecidos.

---

## FASE 5 — Remoção dura (após 1 release de no-op)

### TG-13 — Remover `--json` do parser + help + docs  ·  EARS: JTT-043
**Arquivos:** `packages/cli/src/lib/args.mjs`, `bin/prismanage.mjs` (help), README/docs, changelog
- [ ] **Test:** `parseArgs(['--json'])` não trata mais como flag conhecida especial; suíte verde.
- [ ] **Impl:** remover o ramo `--json` de `args.mjs` (`:35`) e do help (`:86`, `:129`); changelog + bump (minor ou próximo major conforme D-03).
- [ ] **Review:** nenhuma regressão; `--json` some da superfície pública.

---

## Wave final — dois checkers
- [ ] **Anti-pattern checker** (`_engine/`, `bin/`): render puro, sem efeitos colaterais; nenhum `console.log` de envelope resta.
- [ ] **Bugs checker** (consumidores migrados): nenhum `JSON.parse` órfão sobre saída do prismanage; regex de PR ainda casa.

## Definition of Done (feature)
- [ ] Todo requisito `JTT-NNN` coberto por teste (contrato + parsing + determinismo).
- [ ] Suíte `node --test` verde · sem regressão.
- [ ] Teste de **integração**: rodar o CLI ponta-a-ponta e um parser de referência extrai status/message/fix_hint de vários domínios.
- [ ] `status.md` atualizado e `decisions.md` registra D-01..D-04.
- [ ] `--json` no-op por 1 release antes da remoção dura (Fase 5).

## Rastreabilidade TG → EARS → arquivos

| TG | EARS | Arquivos | Pronto p/ buildar |
|----|------|----------|-------------------|
| TG-01 | JTT-001..008,030 | `_engine/render.mjs`, `bin/prismanage.mjs` | ⚠️ depende D-01/D-04 |
| TG-02 | JTT-010,011 | `_engine/context.mjs` | ✅ agora |
| TG-03 | JTT-020,021,030 | `_engine/render.mjs`, `bin/prismanage.mjs` | ✅ agora |
| TG-04 | JTT-013,014 | `_engine/render.mjs` | ✅ agora |
| TG-05 | JTT-007 | `src/github/**` | ✅ agora |
| TG-06 | JTT-050,031 | `workflows/prismanage-task.mjs` (+ plan/implement) | ✅ agora |
| TG-07 | JTT-050 | `hooks/pre-push.cjs` | ✅ agora |
| TG-08 | JTT-050,007 | `hooks/{pretool,session}-guard.mjs` | ✅ agora |
| TG-09 | JTT-001..008 | `src/**` demais domínios | ✅ agora |
| TG-10 | JTT-041,042 | `bin/prismanage.mjs` | ⚠️ afeta prod (comportamental) |
| TG-11 | JTT-051 | `templates/claude/**` | ⚠️ afeta prod (prompts) |
| TG-12 | JTT-052 | guia + changelog | ✅ agora |
| TG-13 | JTT-043 | `lib/args.mjs`, help, docs | ⚠️ afeta prod (remoção) |
