---
feature: "context-layer"
type: tests
title: "Context Layer — Testes"
updated: "2026-07-14"
created: "2026-07-13"
aliases: ["context-layer-tests"]
cssclasses: [spec, spec-tests]
tags: [spec, tests]
---

# Testes — Context Layer

Estratégia de teste da feature: cada requisito `CTX-NNN` do [ears.md](ears.md) tem ao menos um teste. Preenchida incrementalmente por TG (cada TG marca sua linha ao mergear).

**Referências:** [prd.md](prd.md) · [ears.md](ears.md) · [tasks.md](tasks.md) · [decisions.md](decisions.md)

## Estratégia

Predominam **unitários de função pura** (o padrão do repo: exports puros testados com `node:test` + `node:assert/strict`, zero rede). Onde há IO ao GitHub, o teste usa um **seam injetável** (gateway em memória) — nunca rede real. Três reforços transversais:

1. **Caracterização antes de extrair:** ao migrar/endurecer código existente (journal, review, check context), um snapshot da saída atual prova **zero mudança de comportamento** antes do refactor.
2. **Concorrência (TG-03):** teste que simula dois writers na mesma ref e prova que nenhuma escrita é perdida (seam de gateway que interleava um segundo writer entre o get e o patch).
3. **Snapshot de `renderForRole` por papel (TG-08):** o reviewer não recebe o diário inteiro; cada papel recebe só o seu recorte.

## Cobertura por requisito

| Requisito | Tipo | Arquivo de teste | Status |
|---|---|---|---|
| CTX-001, CTX-002 | unit | `test/markers.test.mjs` | `[x]` (TG-01) |
| CTX-003, CTX-004, CTX-005 | unit | `test/packet.test.mjs` | `[ ]` (TG-02/#47) |
| CTX-006 | unit + integração (seam) | `test/journal-concurrency.test.mjs`, `test/journal.test.mjs`, `test/context-write.test.mjs` | `[x]` (TG-03/#48, TG-07/#52) |
| CTX-007 | unit (seam) | `test/context-read.test.mjs` | `[ ]` (TG-04) |
| CTX-008 | unit | `test/pointers.test.mjs` | `[ ]` (TG-05) |
| CTX-009 | unit (seam) + idempotência | `test/context-write.test.mjs` | `[x]` (TG-06/#51) |
| CTX-010 | unit + snapshot por papel | `test/render.test.mjs` | `[ ]` (TG-08) |
| CTX-011 | unit (cache hit/expiry) | `test/context-read.test.mjs` | `[ ]` (TG-09) |
| CTX-012 | integração (hook) | `test/rehydrate-*.test.mjs` | `[ ]` (TG-10) |
| CTX-013 | caracterização (snapshot --agent-format) | `test/context.test.mjs` | `[ ]` (TG-11) |
| CTX-014 | integração (seam) | `test/issues-from-spec` | `[ ]` (TG-12) |
| CTX-015 | integração (seam) | `test/review.test.mjs` | `[ ]` (TG-13) |
| CTX-016 | unit (verdict no packet) | `test/packet.test.mjs` | `[ ]` (TG-02/#47) |
| CTX-017 | gate (import-lint) | bloco `gates` das issues de `src/lib/context/*` | `[ ]` (TG-02/#47) |

## Comandos

```bash
# Toda a suíte do CLI
pnpm --filter prismanage test
# Lint (flat config — gate real)
pnpm --filter prismanage lint
# Um arquivo
node --test packages/cli/test/packet.test.mjs
# Invariante de camada CTX-017 (deve retornar 0)
grep -rn "github/lib" packages/cli/src/lib/context/
```

## Fora de escopo (explícito)

- **Rede real com a API do GitHub** — todo IO é testado via seam injetável (gateway em memória). O caminho de rede real é exercido só pelos gates vivos (`--dry-run`, `check gates`).
- **Consumir o loop de feedback (CTX-016)** — o packet só EXPÕE o verdict estruturado; medir se o briefing ajudou fica para milestone futuro.
- **Eliminar a janela TOCTOU (CTX-006)** — impossível sem If-Match na plataforma; o teste prova convergência (bounded), não atomicidade.

## Gaps conhecidos

- [ ] Bug minor pré-existente: `cycle.mjs` `REVIEW_HEADER_RE` hardcoda `pr-reviewer · opus` → verdict `unknown` para review assinado por persona (achado da review de EARS; não é regressão do TG-01). Endereçar quando TG-13 tocar review.
- [ ] Regressão minor (TG-01): `parseReviewCycles` perde ciclo se um marcador de review inválido preceder um válido no MESMO comentário (cenário raro — 1 marcador/comentário na prática). Fix: `parseMarker` plural ou fallback ao primeiro `c<N>` válido.
