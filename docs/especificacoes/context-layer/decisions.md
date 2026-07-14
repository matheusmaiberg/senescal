---
feature: "context-layer"
type: decisions
title: "Context Layer — Decisões"
updated: "2026-07-14" # YYYY-MM-DD (última edição)
created: "2026-07-13" # YYYY-MM-DD (não muda)
aliases: ["context-layer-decisions"]
cssclasses: [spec, spec-decisions]
tags: [spec, decisions]
---

# Context Layer — Decisões (log ADR-lite)

> Registro do **porquê**. Toda decisão não-óbvia entra aqui — assim agentes
> não re-litigam nem se contradizem. Append-only: não apague; marque como `revisada` e
> adicione a nova. Mantenha a mais recente no topo.

## D-02 — Namespace `ctx`: 4º namespace de marcador, para comentários de contexto
- **Data:** 2026-07-14
- **Tipo:** técnica
- **Status:** aceita
- **Decisão:** a Context Layer ancora seus comentários duráveis num 4º namespace de
  marcador, `ctx`, com a seção como atributo: `<!-- prismanage:ctx section=<section> -->`
  (emitido/reconhecido EXCLUSIVAMENTE via `markers.mjs` — CTX-001/002). Um comentário
  por par (issue, section), SEM filtro de autor: escritores distintos que fazem upsert
  da mesma seção atualizam o MESMO comentário (diferente do diário, que é por autor).
  `section` validada por `/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/` — espaço ou `-->`
  corromperiam o parse do marcador. `upsertContextComment` é substituição DECLARATIVA
  idempotente (estado final desejado); mutação preservadora é `editContext` (TG-07).
- **Contexto / porquê:** CTX-001 previa `ctx` "SOMENTE se a decisão pendente criar um
  4º" — esta decisão o cria. Reusar `spec`/`journal`/`review` misturaria semânticas:
  `spec` ancora issues geradas de spec, `journal` é append-only por autor, `review` é
  por ciclo. O comentário de contexto é substituição idempotente por seção — outro
  regime de escrita.
- **Impacto:** `packages/cli/src/github/lib/context-write.mjs` (TG-06/#51, TG-07/#52);
  consumidores TG-12 (#57) e TG-13 (#58). A escrita herda o D-01 (re-fetch antes do
  write + verify-and-retry bounded, sem If-Match na plataforma), com read-back de
  IGUALDADE normalizada (semântica replace) em vez de contenção (semântica append).

## D-01 — Concorrência de escrita do diário: append-only + re-fetch, sem CAS atômico
- **Data:** 2026-07-14
- **Tipo:** técnica
- **Status:** aceita
- **Decisão:** o mecanismo DEFAULT de escrita do diário é **append-only**:
  `appendJournalEntry` re-busca o body do comentário-diário (GET barato, imediatamente
  antes do PATCH) e re-deriva o append (`deriveNextJournalBody`) a partir desse body
  fresco, dentro de um loop verify-and-retry limitado (`MAX_APPEND_ATTEMPTS = 3`).
  O body do PATCH **nunca** é derivado de um read estável (ex.: a lista de comentários
  lida no início da função) — isso seria um PATCH cego last-write-wins.
- **Contexto / porquê:** o `PATCH /repos/{owner}/{repo}/issues/comments/{id}` do GitHub
  **não** expõe `If-Match`/compare-and-set atômico — `ETag`/`If-None-Match` só valem em
  `GET` (cache condicional, 304), nunca em escrita. Portanto **CAS atômico é
  impossível na plataforma**: a janela TOCTOU entre o re-fetch e o PATCH é **reduzida e
  bounded por retry**, jamais eliminada. O read-back de verificação (uma segunda GET
  logo após o PATCH) usa **contenção, não igualdade estrita**: a escrita é boa se a
  nova entrada sobreviveu **E** nada que estava no `fresh` sumiu. Retry só quando
  conteúdo **DESAPARECEU** (clobber real) — um append concorrente benigno (que só
  ACRESCENTA) preserva ambos e converge sem retry (igualdade estrita causaria retry
  falso e RE-anexaria a entrada, duplicando-a). No retry, o `fresh` já contém a
  escrita do concorrente e o append re-mescla ambas, convergindo em no máximo
  `MAX_APPEND_ATTEMPTS` tentativas; esgotadas, lança fail-loud.
- **Alternativas rejeitadas:**
  - **(a) PATCH cego (comportamento anterior)** — deriva o novo body de um snapshot
    lido uma única vez no início da função; se outro escritor anexa entre o read e o
    write, essa entrada é silenciosamente perdida (lost-update clássico). Rejeitado:
    é exatamente o bug que este contrato existe para prevenir.
  - **(b) Um comentário por entrada (append no nível de API, sem merge de body)** —
    eliminaria a colisão de escrita, mas quebra o contrato de **um único**
    comentário-diário por issue/autor, do qual dependem `hasJournalMarker`,
    `isLastEntryDuplicate` e o consumo por outros TGs. Rejeitado: fora de escopo,
    mudaria o formato on-disk.
  - **(c) `If-Match`/CAS atômico via ETag no PATCH** — inexistente na API REST de
    comentários do GitHub (ETag só é honrado em requisições `GET`). Rejeitado: não é
    uma opção disponível na plataforma, não uma escolha de design.
- **Limitações conhecidas (janelas residuais — bounded, não zeradas):**
  - **(i) Janela re-fetch→PATCH:** se um segundo escritor comita entre o `fresh`
    (GET) e o PATCH de A, e o PATCH de A pousa por último, A sobrescreve a entrada do
    concorrente. O read-back de A **não** detecta (o body lido de volta é o próprio
    write de A, íntegro). É a manifestação direta da ausência de CAS atômico — bounded
    pela estreiteza da janela, não eliminável sem `If-Match`. Os testes de concorrência
    provam **convergência para os interleavings cobertos** (B inteiro antes do write de
    A; clobber após o PATCH de A), **não** ausência universal de perda nesta janela.
  - **(ii) Janela de criação concorrente:** dois escritores sem comentário-diário
    existente ambos passam por `list()→não-encontra→create()`, criando **dois**
    comentários-diário. Não é lost-update (ambas as entradas sobrevivem, em comentários
    separados), mas quebra o invariante de **um** comentário-diário por autor — appends
    futuros via `find()` pegam só o primeiro; entradas do segundo ficam órfãs. Rara
    (exige dois `create` na mesma janela de propagação do POST) e sem correção barata
    sem CAS; aceita como resíduo. Um `check` de reconciliação (mesclar diários
    duplicados) fica para trabalho futuro se ocorrer na prática.
- **Impacto:** `packages/cli/src/github/lib/journal.mjs` (`appendJournalEntry`,
  `deriveNextJournalBody`, `getIssueComment`, gateway injetável); CTX-006; TG-06
  (`upsertContextComment`, #51) e TG-07 (`editContext`) herdam este mesmo contrato —
  todo escritor read-mutate-write da Context Layer deve re-fetch-antes-do-write e
  nunca derivar o PATCH de um read estável.
