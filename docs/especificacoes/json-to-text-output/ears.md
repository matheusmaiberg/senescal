---
feature: "json-to-text-output"
type: ears
title: "Json To Text Output — EARS"
updated: "2026-07-04" # YYYY-MM-DD (última edição)
created: "2026-07-04" # YYYY-MM-DD (não muda)
prefix: "JTT"   # prefixo dos requisitos, ex.: BE | PAY | ADM
aliases: ["json-to-text-output-ears"]
cssclasses: [spec, spec-ears]
tags: [spec, requirements]
---

# EARS — Json To Text Output

## Convenções

| Tipo EARS | Template |
|---|---|
| Ubíquo | "O sistema deve `<resposta>`" |
| Evento | "QUANDO `<gatilho>`, o sistema deve `<resposta>`" |
| Estado | "ENQUANTO `<estado>`, o sistema deve `<resposta>`" |
| Indesejado | "SE `<condição>`, o sistema deve `<resposta>`" |
| Opcional | "ONDE `<feature incluída>`, o sistema deve `<resposta>`" |

---

## 1. Contrato de texto (comando único)

**JTT-001** — O sistema deve emitir, para todo comando `check/sync/run/make`, uma
1ª linha no formato `<STATUS> <domain>/<action>/<subcommand>[ — <message>][ [dry-run]] (<ms>ms)`, com `<STATUS>` ∈ `{OK, AVISO, ERRO}`.

**JTT-002** — O sistema deve iniciar a 1ª linha com o token de status
(`^(OK|AVISO|ERRO)\b`), de modo que um parser identifique o veredito lendo só a
primeira palavra.

**JTT-003** — QUANDO um resultado tem `details[]`, o sistema deve emitir cada
detalhe em sua própria linha prefixada por `· ` (U+00B7 + espaço), preservando um
detalhe vazio como linha em branco.

**JTT-004** — QUANDO um resultado tem `fix_hint`, o sistema deve emitir no máximo
uma linha prefixada por `fix: ` com o texto da dica.

**JTT-005** — QUANDO um resultado tem `open_questions[]`, o sistema deve emitir
uma linha `? <pergunta>` por questão.

**JTT-006** — QUANDO um resultado tem `next_command`, o sistema deve emitir uma
linha prefixada por `→ ` com o comando sugerido.

**JTT-007** — ONDE o resultado carrega campos extras escalares (ex.: `pr_number`,
`issue_number`, `branch`) ou objetos rasos (ex.: `signals{isMain,dirty}`), o
sistema deve renderizá-los como linhas `· <chave>: <valor>`, achatando aninhados
como `<pai>.<filho>` (ex.: `· signal.isMain: true`).

**JTT-008** — ENQUANTO `dry_run` é `true`, o sistema deve incluir a tag literal
`[dry-run]` na 1ª linha.

## 2. Determinismo e canais

**JTT-010** — O sistema deve escrever o contrato **apenas** em `stdout`.

**JTT-011** — O sistema deve escrever logs de progresso (`log.info/warn/debug/
success`) em `stderr`, nunca em `stdout`.

**JTT-012** — SE `process.stdout.isTTY` é falso (pipe/agente/CI), o sistema deve
emitir a saída sem nenhum código de escape ANSI.

**JTT-013** — O sistema deve produzir bytes idênticos para entradas idênticas,
exceto o campo de tempo `(<ms>ms)`.

**JTT-014** — QUANDO `PRISMANAGE_NO_TIMING` está setada, o sistema deve omitir o
sufixo `(<ms>ms)`, tornando a saída 100% determinística para snapshots.

## 3. Orquestrador (`check <domain>`)

**JTT-020** — Para `check <domain>`, o sistema deve emitir uma 1ª linha agregada
`<STATUS> <domain> check — <n> ok, <m> aviso, <k> erro (<ms>ms)`.

**JTT-021** — O sistema deve emitir, após o cabeçalho, um bloco por sub-check na
ordem determinística de execução, cada bloco começando por `<STATUS> <subcommand>`.

## 4. Helper central

**JTT-030** — O sistema deve renderizar toda saída de comando por um único módulo
`_engine/render.mjs` (`renderResult`/`renderCheck`/`renderStatus`), sem nenhum
`console.log(JSON.stringify(...))` de envelope no `bin/prismanage.mjs`.

**JTT-031** — O sistema deve manter as funções do engine (`runPlugin`,
`getStatus`, `listPlugins`) retornando o objeto estruturado, para consumo
programático por import direto.

## 5. Remoção do `--json` (faseada)

**JTT-040** — ENQUANTO nas Fases 1-3, o sistema deve manter `--json` funcional e
inalterado (migração additiva, sem quebra).

**JTT-041** — QUANDO na Fase 4, o sistema deve tratar `--json` como no-op: imprime
o texto e emite em `stderr` um aviso único de descontinuação.

**JTT-042** — SE `--json` é passado após a Fase 4, o sistema **não** deve falhar
com "flag desconhecida" (a flag continua aceita pelo parser, apenas ignorada).

**JTT-043** — QUANDO na Fase 5, o sistema deve remover `--json` de `args.mjs`, do
help e da documentação, registrando a remoção no changelog com bump de versão.

## 6. Consumidores e prompts

**JTT-050** — Antes de qualquer mudança em `--json` (Fase ≤ 4), os consumidores
programáticos (`prismanage-task.mjs`, `pretool-guard.mjs`, `session-guard.mjs`,
`pre-push.cjs` reviews) devem ser migrados para import direto das funções do
engine.

**JTT-051** — QUANDO a Fase 4 concluir, os prompts para IA (`skills/prismanage.md`,
`commands/prismanage.md`, `agents/*.md`) e workflows não devem mais instruir o uso
de `--json`.

**JTT-052** — O sistema deve fornecer um guia de migração para repos consumidores
(ex.: fimdatrilha), incluindo re-materialização via `prismanage setup run claude`.

---

## Rastreabilidade

| Requisito | Domínio | Arquivo(s) afetado(s) |
|---|---|---|
| JTT-001..008 | contrato texto | `packages/cli/src/_engine/render.mjs` (novo) |
| JTT-010..014 | canais/determinismo | `render.mjs`, `src/_engine/context.mjs` (logger→stderr) |
| JTT-020..021 | orquestrador | `render.mjs`, `src/_engine/orchestrator.mjs`, `bin/prismanage.mjs` |
| JTT-030..031 | helper central | `render.mjs`, `bin/prismanage.mjs`, `src/_engine/runner.mjs` |
| JTT-040..043 | remoção `--json` | `src/lib/args.mjs`, `bin/prismanage.mjs` |
| JTT-050 | consumidores | `templates/claude/workflows/*.mjs`, `templates/claude/hooks/*.mjs`, `packages/cli/hooks/pre-push.cjs` |
| JTT-051..052 | prompts/migração | `templates/claude/skills\|commands\|agents/*` + guia |
