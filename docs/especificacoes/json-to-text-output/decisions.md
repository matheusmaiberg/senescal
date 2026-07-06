---
feature: "json-to-text-output"
type: decisions
title: "Json To Text Output — Decisões"
updated: "2026-07-04" # YYYY-MM-DD (última edição)
created: "2026-07-04" # YYYY-MM-DD (não muda)
aliases: ["json-to-text-output-decisions"]
cssclasses: [spec, spec-decisions]
tags: [spec, decisions]
---

# Json To Text Output — Decisões (log ADR-lite)

> Registro do **porquê**. Append-only; mantenha a mais recente no topo.

## D-05 — Duas audiências, dois canais (texto p/ IA, import direto p/ scripts)
- **Data:** 2026-07-04
- **Tipo:** técnica
- **Status:** aceita
- **Decisão:** a IA passa a consumir a saída de **texto**; scripts/hooks que
  precisam de dados tipados **importam a função do engine** (`runPlugin`,
  `getStatus`, `listPlugins`), que já retorna o objeto estruturado.
- **Contexto / porquê:** o `--json` existia para servir os dois com uma saída só.
  `runPlugin()` já devolve o envelope como objeto; serializar→`JSON.parse` é
  roundtrip desnecessário. O padrão já existe (`pre-push.cjs` importa
  `listPlugins`). Separar os canais torna o `--json` redundante.
- **Alternativas rejeitadas:** manter `--json` só para scripts — perpetua a
  divergência de dois formatos e o custo de manutenção; a IA continuaria tentada
  a usá-lo.
- **Impacto:** `prismanage-task.mjs`, `pretool-guard.mjs`, `session-guard.mjs`,
  `pre-push.cjs`; EARS JTT-031, JTT-050.

## D-06 — `--json` sai em fases, com etapa no-op (nunca big-bang)
- **Data:** 2026-07-04
- **Tipo:** técnica
- **Status:** aceita
- **Decisão:** `--json` permanece additivo nas Fases 1-3; vira **no-op + aviso
  em stderr** na Fase 4; só é removido do parser na Fase 5, após ≥1 release.
- **Contexto / porquê:** consumidores externos (repos que materializam os
  templates) podem passar `--json` em scripts próprios. No-op evita "flag
  desconhecida" e dá janela de migração.
- **Alternativas rejeitadas:** remover de uma vez — quebraria consumidores no
  primeiro release.
- **Impacto:** `bin/prismanage.mjs`, `lib/args.mjs`; EARS JTT-040..043.

## D-07 — Logs de progresso vão para stderr; stdout carrega só o contrato
- **Data:** 2026-07-04
- **Tipo:** técnica
- **Status:** aceita
- **Decisão:** `makeLogger` (`context.mjs`) escreve em `stderr`; `stdout` fica
  exclusivo do contrato de texto.
- **Contexto / porquê:** hoje, em modo não-json, `log.info` vaza no stdout e se
  mistura com a linha de status (visto ao rodar `docs check conventions`),
  impedindo um contrato parse-estável. Separar canais é pré-condição do parse.
- **Alternativas rejeitadas:** continuar silenciando logs por `jsonMode` — não
  resolve o modo texto, que é justamente o novo padrão.
- **Impacto:** `_engine/context.mjs`; EARS JTT-010, JTT-011.

<!-- Decisões fechadas pelo dono em 2026-07-06 (via widget de escolha) -->

## D-01 — Tokens de status
- **Data:** 2026-07-06 · **Tipo:** técnica · **Status:** aceita
- **Decisão:** `OK / WARN / ERR` (ASCII). O dono priorizou economia de token e
  neutralidade ASCII sobre o pt-BR.
- **Alternativa rejeitada:** `OK/AVISO/ERRO` (pt-BR, mais legível, ~1 token a mais).
- **Impacto:** TG-01 — mapear `ok/warn/error → OK/WARN/ERR` em `render.mjs`.

## D-02 — Manter `(<ms>ms)` na saída
- **Data:** 2026-07-06 · **Tipo:** técnica · **Status:** aceita
- **Decisão:** manter `(<ms>ms)` no fim da 1ª linha + `PRISMANAGE_NO_TIMING=1`
  para saída determinística em snapshots/testes.
- **Impacto:** TG-04 — `render.mjs`.

## D-03 — Release da remoção dura (Fase 5)
- **Data:** 2026-07-06 · **Tipo:** dono/negócio · **Status:** aceita
- **Decisão:** remoção dura do `--json` já num **minor** (após ≥1 release de
  no-op, por D-06) — NÃO esperar o próximo major. Escolha semver-relaxada
  consciente: prismanage tem consumidores controlados (fimda + templates
  re-materializáveis), então quebrar num minor é aceitável para o dono.
- **Alternativa rejeitada:** esperar o próximo major (semver estrito) — mais
  lento, código morto por mais tempo.
- **Impacto:** TG-13 — bump minor + changelog.

## D-04 — Prefixo de detalhe
- **Data:** 2026-07-06 · **Tipo:** técnica · **Status:** aceita
- **Decisão:** `· ` (U+00B7 middot), já usado no ramo atual do bin — distinto de
  listas markdown e de linhas de diff.
- **Alternativa rejeitada:** `- ` (hífen) — familiar, mas colide visualmente com diffs.
- **Impacto:** TG-01 — achatar extras escalares em `· chave: valor`.
