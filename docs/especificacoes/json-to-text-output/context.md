---
feature: "json-to-text-output"
type: context
title: "Json To Text Output — Contexto"
updated: "2026-07-04" # YYYY-MM-DD (última edição)
created: "2026-07-04" # YYYY-MM-DD (não muda)
aliases: ["json-to-text-output-context"]
cssclasses: [spec, spec-context]
tags: [spec, context]
---

# Json To Text Output — Contexto para o agente (onboarding)

> O que um agente precisa saber **antes de tocar o código**. Aponte para este
> arquivo em vez de repetir tudo.

## Leia primeiro (na ordem)
1. `packages/cli/src/_engine/list.mjs` — **o piloto**. `printList()` é o molde do
   contrato: ordenação determinística, agrupado, ANSI só em TTY, `--names`;
   `listPlugins()` fica exportada p/ consumo programático. Espelhe este estilo.
2. `packages/cli/bin/prismanage.mjs` — onde o `--json` é emitido (`:209` status,
   `:258` check, `:320` dispatch) **e** onde vivem os ramos human-readable
   divergentes. É o arquivo que mais muda (vira chamadas a `render.mjs`).
3. `packages/cli/src/_engine/runner.mjs` — monta o **envelope** (`schema_version,
   status, results[{ok,message,fix_hint,details,open_questions,...extras}],
   duration_ms, retry_command, ...`). NÃO mudar a forma do objeto; só a render.
4. `packages/cli/src/_engine/context.mjs` — `makeLogger(jsonMode)`. Vai passar a
   escrever em stderr (D-07).
5. `packages/cli/src/lib/args.mjs` — parser; `--json` em `:35`/`:83`.
6. `packages/cli/src/_engine/orchestrator.mjs` — `check <domain>` (agregação).

## Padrão a espelhar
`printList()` (`list.mjs`) — TTY-aware, determinístico, sem serialização para o
caminho humano/IA e função exportada para o caminho programático. `render.mjs` é
a generalização disso para `check/sync/run/make/status`.

## Glossário do domínio
- **envelope** — o objeto que `runPlugin` retorna (não muda).
- **contrato de texto** — a projeção em stdout que a IA lê (novo, este épico).
- **extras** — campos que plugins anexam além do base (`signals`, `pr_number`,
  `branch`, `next_command`). No texto viram `· chave: valor`.
- **import direto** — consumidor programático chama `runPlugin()`/`getStatus()`/
  `listPlugins()` e lê o objeto, em vez de `JSON.parse(stdout)`.

## Invariantes inquebráveis
- Nesta feature, **zero mudança na forma do objeto** retornado pelos plugins/engine.
- `stdout` = só contrato. `stderr` = logs. Sem exceção.
- Sem ANSI quando `!process.stdout.isTTY`.
- Nenhuma fase remove `--json` antes de os consumidores estarem migrados.

## Do / Don't
- ✅ Centralizar a render em UM módulo (`_engine/render.mjs`).
- ✅ Migrar consumidor para import direto ANTES de mexer no `--json`.
- ✅ Testar o contrato com `PRISMANAGE_NO_TIMING=1` (determinismo).
- ❌ NÃO editar `gh --json` / `wrangler --json` (CLIs de terceiros).
- ❌ NÃO tratar os "~79 arquivos" como 79 edições — a maioria é falso positivo.
- ❌ NÃO fazer plugin emitir JSON próprio.

## Consumidores conhecidos (migrar — ver tasks TG-06..08)
- `templates/claude/workflows/prismanage-task.mjs` (`JSON.parse`, `throw` se não-JSON)
- `templates/claude/workflows/{plan-milestone,implement-milestone-issues}.mjs` (`--json`)
- `templates/claude/hooks/{pretool-guard,session-guard}.mjs` (`signals.isMain/dirty`)
- `packages/cli/hooks/pre-push.cjs` (reviews + pre-push plugins; `listPlugins` já migrado)
- Repos externos (ex.: fimdatrilha `.claude/skills/prismanage.md`, materializado do template)

## Comandos úteis
- Rodar um comando: `node packages/cli/bin/prismanage.mjs docs check conventions`
- Ver o envelope atual: `… docs check conventions --json`
- Testes: `node --test packages/cli/test/`
- Piloto de referência: `node packages/cli/bin/prismanage.mjs list --names`

## Fonte de verdade
O contrato de texto é definido por `_engine/render.mjs` + os snapshots em
`packages/cli/test/`. Este doc é intenção; o código e os snapshots são a verdade.
