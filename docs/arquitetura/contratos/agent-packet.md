# ContextPacket — contrato de contexto por papel

> O que um agent recebe ao começar via `prismanage github check packet <N> --role <papel>`?

**Tag:** [ESPECÍFICO] — contrato do `ContextPacket` e do recorte por papel (`renderForRole`). Sistema multi-agente completo em [`agents.md`](../sistemas/agents.md) — este documento **não** o reescreve.

---

## O que é [MOLDE]

O `ContextPacket` é o contexto que o agent **auto-carrega** no primeiro passo — o orquestrador passa só `#N + --role`, o comando expande (rede) o packet completo e imprime o recorte markdown do papel em stdout. Handoff por **ponteiro**, não por paste: o body da issue nunca viaja na janela do orquestrador.

---

## ContextPacket [MOLDE]

Camada `lib/context/packet.mjs` — PURO, sem rede. Cada packet é imutável (`Object.freeze`).

| Campo | Tipo | Descrição |
|---|---|---|
| `ref` | `string` | Identificador canônico: `owner/repo#N` (carimbo de frescor CTX-005) |
| `generatedAt` | `string` | ISO-8601 UTC da montagem |
| `etag` | `string \| null` | etag opcional da fonte por ref (cache CTX-011) |
| `sections` | `ReadonlyArray<ContextSection>` | Seções montadas por `Promise.allSettled` (uma fonte falida ≠ packet falido — CTX-007) |
| `verdicts` | `ReadonlyArray<{verdict, cycle, ref}>` | Verdicts parseados de reviews assinados (CTX-016): `approve \| needs_fixes \| reject` |

**`ContextSection`**: `{ name, completeness, items[] }`

| `completeness` | Significado |
|---|---|
| `authoritative` | Fonte respondeu completa |
| `best-effort` | Fonte respondeu mas com sub-fonte degradada |
| `missing` | Fonte rejeitada OU vazia |

**`ContextItem`**: `{ value, source, provenance, verified, stale }`

| `provenance` | Deriva de |
|---|---|
| `pointer` | path/glob/ears-id (resolvível) |
| `fact` | corpo da issue / comentário humano |
| `agent-assertion` | diário/review assinado por ator de ACTORS → `verified: false` |

---

## Seções do packet [ESPECÍFICO]

Quatro seções, cada uma de uma fonte independente (4 slots `Promise.allSettled`):

| Seção | Fonte | Items típicos |
|---|---|---|
| `body` | `GET /repos/owner/repo/issues/N` → campo `body` | 1 item (texto cru da issue) |
| `spec` | `extractSpecPointers(body)` — bullets da seção `## Spec` | N paths (`label: path`) |
| `journal` | `parseJournalEntries()` sobre comentários | N entradas (`data · stage`) |
| `reviews` | `parseMarker('review', body)` + `HEADER_RE` local | N reviews (`c<N> — assinatura — verdict`) |

---

## Recorte por papel [ESPECÍFICO]

`ROLE_VIEWS` (projeção de `lib/roles.mjs` sobre o campo `view`). Papel custom (via `journal.actors`) sem entrada cai em `DEFAULT_VIEW` (= `humano`).

| Papel | order (seções na ordem de render) | tail (corte) |
|---|---|---|
| **spec-planner** | body, spec, journal, reviews | nenhum — histórico completo (re-especifica) |
| **implementor** | body, spec, reviews, journal | reviews: 1, journal: 5 (briefing do último ciclo) |
| **pr-reviewer** | body, spec, reviews, journal | journal: 3 (julga o diff, não a novela) |
| **orquestrador** | journal, reviews, body | nenhum (despacha por estado, não implementa) — **SEM spec** |
| **test-author** | body, spec, journal | journal: 5 (TDD pré-implementação) |
| **analista** | body, reviews, journal | journal: 10 (meta-análise pós-merge) — **SEM spec** |
| **humano** / default | body, journal, reviews, spec | nenhum (tudo, DEFAULT_VIEW) |

**Papéis SEM view própria:** `quality-gate` (kind `gate`) → DEFAULT_VIEW.

---

## Comando [ESPECÍFICO]

```bash
prismanage github check packet <ref> --role <papel>
```

| Positional / flag | Obrigatório | Descrição |
|---|---|---|
| `<ref>` | sim | Número (`196`), `#196`, ou substring do título da issue |
| `--role <papel>` | sim | Chave de `ROLE_VIEWS`: `spec-planner \| implementor \| pr-reviewer \| orquestrador \| test-author \| analista \| humano` |

Output: markdown cru em stdout (injetável no prompt do subagente). Envelope estruturado (`succeed(...)`) só traz `issue_number`, `ref`, `role` — o corpo é o texto renderizado.

Validações (na ordem, barato antes de rede):
1. `requireAuth()` — `gh auth status`
2. `requireRoleFlag()` — papel ∈ `ROLE_VIEWS` (erro lista papéis válidos)
3. `requireIssueArg()` — resolve `ref` → `owner/repo#N`

---

## Fallback [ESPECÍFICO]

Se o comando degradar (auth quebrada, rede, ref inválido), o subagente **deve** recuperar o contexto mínimo via:

```bash
gh issue view <N> --json state,body
```

Garantias perdidas no fallback:
- Sem recorte por papel (body inteiro)
- Sem journal/reviews/spec (só state+body)
- Sem completude por seção (CTX-004)
- Sem verdicts estruturados (CTX-016)

O fallback é o **último recurso** — preferir sempre o packet completo.

---

## Princípio [MOLDE]

- **Ponteiro, não paste:** o orquestrador nunca cola o body da issue na própria janela; o subagente auto-carrega via `check packet #N --role <papel>`.
- **Contrato, não memória:** a issue é o contrato entre os papéis; o packet é o recorte determinístico desse contrato por papel.
- **Completude explícita:** cada seção declara `authoritative | best-effort | missing` — o consumidor nunca trata meio-vazio como completo.

---

## Exemplo [ESPECÍFICO]

Packet renderizado para `implementor` (recorte: reviews:1, journal:5):

```markdown
## Contexto — matheusmaiberg/prismanage.ai#196 — github-implementor
> papel: implementor · gerado: 2026-07-31T10:00:00.000Z
> verdicts: c1 needs_fixes

### body [authoritative]
<texto cru do corpo da issue — playbook completo>

### spec [authoritative]
- packages/cli/src/lib/context/packet.mjs
- packages/cli/src/lib/context/render.mjs

### reviews [authoritative] (últimas 1 de 2)
- c2 — pr-reviewer — needs_fixes

### journal [authoritative] (últimas 5 de 12)
- 2026-07-31 09:45 · implementing
- 2026-07-31 09:50 · review
- 2026-07-31 09:55 · fix-1
```

Itens multi-linha (body) vão como bloco cru; itens de valor único vão com bullet `-`. Sufixos: ` ⚠ stale` (ponteiro morto — TG-05) e `_(não verificado)_` (agent-assertion — CTX-003).

---

## Fontes canônicas

| Caminho | Responsabilidade |
|---|---|
| `packages/cli/src/lib/context/packet.mjs` | Tipos (`ContextPacket`, `ContextSection`, `ContextItem`), vocabulários (`PROVENANCE`, `COMPLETENESS`, `SOURCE_KIND`, `VERDICTS`), `makeContextPacket()`, `makeItem()`, `makeSection()`, `deriveCompleteness()`, cache por ref (`memoizePacketByRef`) |
| `packages/cli/src/lib/context/render.mjs` | `renderForRole()`, `ROLE_VIEWS` (projeção de `roles.mjs` sobre `view`), `DEFAULT_VIEW` |
| `packages/cli/src/lib/roles.mjs` | `DEFAULT_ROLE_SPECS` (fonte única de `view` por papel), `resolveRoles()`, `project()` |
| `packages/cli/src/github/lib/context-read.mjs` | `readContext()`, `parseRef()`, extratores puros (`extractSpecPointers`, `extractJournalItems`, `extractReviewItems`), gateway default (4 fontes `Promise.allSettled`) |
| `packages/cli/src/github/check/packet.mjs` | Comando CLI: `requireAuth` → `requireRoleFlag` → `requireIssueArg` → `readContext()` → `renderForRole()` |
| `docs/arquitetura/sistemas/agents.md` | Sistema multi-agente completo (frontmatter, persona, templates, handoff, roster) — **não reescrito aqui** |
