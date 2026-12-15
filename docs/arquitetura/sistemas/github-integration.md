# Integração com GitHub

> **Pergunta canônica:** "Como o senescal fala com GitHub — transport, queries,
> mutations, ciclo?"
>
> **Replicação:** este documento é **molde + valores específicos**. Seções
> `[MOLDE]` são reutilizáveis por outros repositórios que adotarem a convenção;
> seções `[ESPECÍFICO]` descrevem o senescal. A fonte canônica do plano de
> desacoplamento é `packages/cli/docs/desacoplamento-pragmatico.md`.

---

## 1. O que é `[MOLDE]`

A integração com GitHub é o **domínio `src/github/`** — a camada que traduz
comandos do senescal (`check`, `sync`, `make`) em chamadas GraphQL/REST ao
GitHub. No caminho **assíncrono**, o transporte primário é `fetch` nativo com
o token de `requireToken()` (env → `gh auth token`); sem token (ou em falha de
rede), cai para o `gh` CLI como fallback. As variantes **síncronas**
(`execGraphQL`/`execREST`) seguem via `gh`, porque o contrato síncrono não
admite `fetch` (ver §3).

A pergunta que este doc responde: **onde cada tipo de chamada vive, como o
estado da issue (pipeline:*) é mantido, e como o diário (journal) sobrevive a
concorrência sem CAS atômico.**

---

## 2. Estrutura do domínio `[ESPECÍFICO — senescal]`

O domínio segue file-system routing (`_engine/discover.mjs`): o path do arquivo
**é** o comando CLI. Quatro pastas, cada uma com responsabilidade clara:

| Pasta | Ação | Responsabilidade | Exemplos |
|---|---|---|---|
| `check/` | read-only | Ler estado do GitHub (board, issues, PRs, ciclo) | `context.mjs`, `reviews.mjs`, `packet.mjs`, `cycle.mjs` |
| `sync/` | mutations | Escrever estado (push, PR, labels, comentários, milestone) | `push.mjs`, `pr.mjs`, `done.mjs`, `state.mjs`, `journal.mjs` |
| `make/` | criação | Criar issues (individual ou a partir de spec) | `issue.mjs`, `issues-from-spec.mjs` |
| `lib/` | código privado | Transport, queries, mutations, facade, auth, cycle, journal, markers | `transport/graphql.mjs`, `github.mjs`, `auth.mjs` |

**Regra:** plugins (`check/*.mjs`, `sync/*.mjs`, `make/*.mjs`) importam
**somente** de `lib/github.mjs` (facade, Camada 3). Nunca importam diretamente
de `transport/graphql.mjs`, `queries.mjs` ou `mutations.mjs`.

---

## 3. Transport — async: token→fetch primeiro, `gh` fallback; sync: `gh` `[MOLDE]`

O transport (`lib/transport/graphql.mjs`) é a **Camada 1** — a única que toca a
rede. Duas estratégias coexistem:

### 3.1 Primário síncrono: `gh` CLI

```javascript
// lib/transport/graphql.mjs — execGraphQL (síncrono)
export function execGraphQL(query, variables = {}, opts = {}) {
  const payload = JSON.stringify({ query, variables });
  const args = ['api', 'graphql', '--input', '-'];
  if (opts.subIssues) {
    args.push('-H', 'GraphQL-Features: sub_issues');
  }
  const result = ghCli(args, { input: payload, timeout: 30000 });
  const data = parseJson('GraphQL', result);
  return assertNoGraphQLErrors('GraphQL', data);
}
```

### 3.2 Assíncrono: fetch nativo (Node ≥18) com fallback

```javascript
// lib/transport/graphql.mjs — execGraphQLAsync (assíncrono)
export async function execGraphQLAsync(query, variables = {}, opts = {}) {
  const auth = requireToken();
  if (auth.ok) {
    const headers = {
      'Authorization': `Bearer ${auth.token}`,
      'Content-Type': 'application/json',
      'Accept': 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
    };
    const resp = await fetch(GRAPHQL_URL, { method: 'POST', headers, body: payload });
    // ...
  }
  // Token indisponível → fallback gh
  return execGraphQLFallbackAsync(query, variables, opts);
}
```

**De onde vem o token do fetch?** O senescal **nunca** pede token ao usuário —
resolve via `requireToken()` (env primeiro, fallback `gh auth token`; ver §8).
Com token em mãos, o caminho async usa `fetch` nativo direto (sem spawn).
Sem token exportável (auth via socket/keyring do `gh`), o async cai para o
fallback `gh` — é a compatibilidade que o caminho síncrono preserva sempre.
A env setada elimina ainda os ~143ms de spawn de `gh auth token` por processo.

**REST paginado:** `execREST`/`execRESTAsync` usam `gh api --paginate --slurp`
(síncrono) ou fetch nativo com parse de header `Link` (assíncrono). O `--slurp`
envolve as páginas num array externo — evita JSON inválido com >30 itens.

---

## 4. Queries e mutations `[MOLDE]`

### 4.1 Queries — strings puras (678 linhas, zero I/O)

`lib/queries.mjs` é **Camada 2** — recebe IDs como parâmetros, não importa
`config.mjs`. Contém funções que montam strings GraphQL e as enviam via
`execGraphQL`:

```javascript
// lib/queries.mjs — paginação de ProjectV2.items
function fetchAllProjectItems(projectId, contentFragment, extraItemFields = '', onPage = null) {
  const query = `
    query($projectId: ID!, $after: String) {
      node(id: $projectId) {
        ... on ProjectV2 {
          items(first: 100, after: $after) {
            pageInfo { hasNextPage endCursor }
            nodes { id content { ${contentFragment} } ${extraItemFields} }
          }
        }
      }
    }
  `;
  const allItems = [];
  let after = null;
  do {
    const data = execGraphQL(query, { projectId, after });
    const nodes = data?.data?.node?.items?.nodes ?? [];
    allItems.push(...nodes);
    if (onPage && onPage(nodes)) break; // early-exit
    after = pageInfo.hasNextPage ? pageInfo.endCursor : null;
  } while (after);
  return allItems;
}
```

**Nota importante:** `queries.mjs` tem 678 linhas mas **zero rede/shell/disco**
— são strings GraphQL + lógica de paginação pura. O plano de desacoplamento
(`desacoplamento-pragmatico.md` §1) explicitamente **não** manda quebrar este
arquivo: a régua de linhas mede o sintoma errado.

### 4.2 Mutations — writes com retry

`lib/mutations.mjs` também é **Camada 2**. Diferença chave: toda mutation
retorna `{ ok, data?, error? }` — **nunca** joga exceção. Inclui `withRetry`
(backoff exponencial) para resiliência:

```javascript
// lib/mutations.mjs — retry genérico
export async function withRetry(fn, opts = {}) {
  const { maxAttempts = 3, initialDelayMs = 500, factor = 2 } = opts;
  let delay = initialDelayMs;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try { return await fn(); }
    catch (err) {
      if (attempt === maxAttempts) throw err;
      await new Promise((r) => setTimeout(r, delay));
      delay = Math.min(delay * factor, 30_000);
    }
  }
}
```

---

## 5. Facade `github.mjs` — o hotspot de 723 linhas `[ESPECÍFICO — senescal]`

`lib/github.mjs` é a **Camada 3** — um barril que re-exporta as funções de
Camada 2 com os IDs de config já preenchidos (`projectId`, `fieldId`,
`owner`/`repo`). É o **único** arquivo que plugins (`check/`, `sync/`, `make/`)
devem importar.

### 5.1 Diagrama de camadas (extraído do arquivo)

```
CAMADA 0: zero deps internas
  lib/text.mjs    lib/config.mjs    lib/git.mjs
         │
CAMADA 1: transporte puro
  lib/sh.mjs
  lib/transport/graphql.mjs  ◄── sh.mjs
         │
CAMADA 2: domínio
  lib/auth.mjs      ◄── sh.mjs
  lib/queries.mjs   ◄── transport/graphql.mjs
  lib/mutations.mjs ◄── transport/graphql.mjs
         │
CAMADA 3: facade  ◄── ESTE ARQUIVO (github.mjs)
  lib/github.mjs  ◄── auth + queries + mutations + config.mjs
         │
CAMADA 4: plugins
  sync/*.mjs    check/*.mjs    make/*.mjs
  ◄── github.mjs (nunca as camadas inferiores direto)
```

### 5.2 Por que é hotspot de desacoplamento

O `desacoplamento-pragmatico.md` §3 identifica `github.mjs` como **passo 2** do
plano: 723 linhas de facade de rede **sem nenhum port formal**; 42 consumidores
em `github/{check,sync,make}` importam o arquivo inteiro em vez de um contrato
(medição de 2026-12-15 por grep de imports; 48 em `src/` no total). A solução prevista:

1. Definir `github.port` (typedef JSDoc + `assert*` de validação).
2. O facade implementa o port; consumidores passam a depender do **contrato**.
3. Novo teste unitário mockando o port (usando o 1 `mock.fn` existente como molde).

Até lá, a regra é: **plugins importam `github.mjs`, nunca as camadas
inferiores.** A facade é o ponto único de mudança quando o GitHub muda a API.

---

## 6. Cycle — estados da issue via labels `pipeline:*` `[ESPECÍFICO — senescal]`

O ciclo de vida de uma issue é rastreado por **labels exclusivas** no formato
`pipeline:<estado>`. O estado é mutado via `github sync state <N> <estado>`:

| Estado | Significado | Quem seta |
|---|---|---|
| `spec` | Em planejamento | orquestrador / spec-planner |
| `ready` | Playbook pronto, aguardando implementação | orquestrador |
| `implementing` | Em implementação | implementor |
| `fix-1` | Review c1 pediu correções | pr-reviewer |
| `fix-2` | Review c2 pediu correções | pr-reviewer |
| `review` | Gates verdes, aguardando revisão | implementor |
| `escalated` | 3ª falha — spec-planner re-especifica | orquestrador |

**`lib/cycle.mjs`** é **puro** (sem rede) — faz parsing do diário e dos
comentários de review para extrair a timeline do ciclo:

```javascript
// lib/cycle.mjs — parsing de entries do diário
export function parseJournalEntries(journalBody) {
  // Aceita 4 formatos de heading:
  //   ### YYYY-MM-DD · <stage>
  //   ### YYYY-MM-DD · <stage> · <ator>
  //   ### YYYY-MM-DD HH:MM · <stage>
  //   ### YYYY-MM-DD HH:MM · <stage> · <ator>
  const lines = journalBody.split('\n');
  // ... extrai entries, calcula duração entre elas
  return entries.map(({ _ts, ...e }) => e);
}
```

O cycle é consultado por `github check cycle <N>` — retorna timeline, durações,
verdicts de review e resumo de ciclo (entradas por ator, fix cycles, tempo
total). **Funções puras, testáveis via fixture.**

---

## 7. Journal e markers — diário da issue `[ESPECÍFICO — senescal]`

### 7.1 Markers HTML invisíveis

Todo estado idempotente do domínio `github/` é ancorado num **comentário HTML
invisível** no formato:

```html
<!-- senescal:<namespace>[ <token>][ <chave>=<valor> ...] -->
```

`lib/markers.mjs` é o **único** lugar que sabe construir/reconhecer/parsear
esse formato. Exemplos reais em produção:

```html
<!-- senescal:journal -->
<!-- senescal:review c1 -->
<!-- senescal:spec spec=view-layer role=parent -->
```

```javascript
// lib/markers.mjs — construção e parse
export function buildMarker(namespace, { token, attrs } = {}) {
  const segments = [`senescal:${namespace}`];
  if (token !== undefined) segments.push(String(token));
  if (attrs) {
    for (const [key, value] of Object.entries(attrs)) {
      segments.push(`${key}=${value}`);
    }
  }
  return `<!-- ${segments.join(' ')} -->`;
}

export function parseMarker(namespace, text) {
  const m = markerRegex(namespace).exec(text);
  if (!m) return null;
  // ... classifica segmentos em tokens crus vs attrs (chave=valor)
  return { namespace, token: tokens[0] ?? null, tokens, attrs, raw };
}
```

### 7.2 Journal — contrato de concorrência sem CAS atômico

`lib/journal.mjs` mantém um **comentário-diário** por issue, identificado pelo
marker `<!-- senescal:journal -->`. Entradas são acrescentadas via **append**
(PATCH no body do comentário), nunca recriadas.

**O problema:** GitHub não expõe `If-Match`/CAS atômico em PATCH de comentário.
A janela TOCTOU (time-of-check-to-time-of-use) existe — dois agentes podem
ler o mesmo body, appendar entradas diferentes, e um sobrescrever o outro.

**A solução** (TG-03/CTX-006, `decisions.md` D-01):

1. **Append-only:** o body do PATCH **nunca** é derivado de um snapshot antigo.
2. **Re-fetch antes do write:** `deriveNextJournalBody(fresh, entry)` onde
   `fresh` vem de `getIssueComment()` imediatamente anterior ao PATCH.
3. **Verify-and-retry bounded** (até 3 tentativas): read-back detecta clobber
   real (conteúdo desapareceu) vs append benigno (conteúdo preservado).
4. **Dedup por trim** (`isLastEntryDuplicate`): se a última entrada já é
   idêntica (stage + actor + text), retorna `skipped` — idempotência.

```javascript
// lib/journal.mjs — núcleo do contrato de concorrência
export function appendJournalEntry(repoOwner, repoName, issueNumber, entry, login, gateway) {
  const comments = gateway.list();
  const existing = comments.find(c => hasJournalMarker(c.body) && c.user?.login === login);

  if (!existing) {
    // POST não tem janela de lost-update
    const created = gateway.create(renderJournalEntry(entry));
    return { result: 'created', commentId: created.id };
  }

  for (let attempt = 0; attempt < MAX_APPEND_ATTEMPTS; attempt++) {
    // Re-fetch IMEDIATAMENTE ANTES do write — nunca usar snapshot stale
    const fresh = gateway.get(existing.id).body;
    const next = deriveNextJournalBody(fresh, entry);
    if (next.action === 'skip') return { result: 'skipped' };

    const patched = gateway.patch(existing.id, next.body);

    // Read-back por CONTENÇÃO: a escrita é boa se a entrada sobreviveu
    // E nada que estava em fresh sumiu (append concorrente benigno OK)
    const after = gateway.get(existing.id).body;
    if (after.includes(entryText.trimEnd()) && after.includes(fresh.trimEnd())) {
      return { result: 'appended' };
    }
    // Clobber real → retry (no próximo giro, fresh já inclui a escrita do concorrente)
  }
  throw new Error(`Concorrência não convergiu após ${MAX_APPEND_ATTEMPTS} tentativas`);
}
```

---

## 8. Auth — resolução de token `[MOLDE]`

`lib/auth.mjs` resolve o token GitHub numa **ordem de precedência** que espelha
o próprio `gh`:

```javascript
// lib/auth.mjs — requireToken (memoizado por processo)
export function requireToken() {
  if (_tokenCache !== null) return _tokenCache;

  // 1. Token do ambiente vence sobre o spawn (ZERO spawn)
  //    GH_TOKEN precede GITHUB_TOKEN (mesma ordem do gh)
  const envToken = [process.env.GH_TOKEN, process.env.GITHUB_TOKEN]
    .map(t => (t ?? '').trim())
    .find(Boolean);
  if (envToken) {
    _tokenCache = { ok: true, token: envToken };
    return _tokenCache;
  }

  // 2. Fallback: pergunta ao gh CLI (~143ms de spawn)
  try {
    const token = ghCli(['auth', 'token'], { timeout: 5000 });
    _tokenCache = { ok: true, token };
    return _tokenCache;
  } catch {
    _tokenCache = { ok: false, token: null, error: 'Token não disponível' };
    return _tokenCache;
  }
}
```

**Por que memoizar?** Cada invocação do CLI é um processo novo (cadeia de
hooks, comandos de agente). A env torna o token um recurso de sessão; dentro
do mesmo processo, o cache evita re-pagar o spawn.

**Project ID:** `getProjectId()` segue a mesma estratégia — config-first
(`githubProject.projectId` do `manage.config.json`), fallback via `gh project
list` com aviso orientando a gravar o valor no config.

---

## 9. Packet — recorte determinístico por papel `[ESPECÍFICO — senescal]`

`check/packet.mjs` é o primitivo do **handoff determinístico** (#196): o
orquestrador passa só `#N + --role <papel>`; o contexto é **expandido** pelo
comando, não carregado pela janela do agente.

```javascript
// check/packet.mjs — compõe funções já testadas
import { readContext } from '../lib/context-read.mjs';       // montagem degradável
import { renderForRole, ROLE_VIEWS } from '../../lib/context/render.mjs'; // recorte por papel

export const VALID_ROLES = Object.freeze(Object.keys(ROLE_VIEWS));
```

O packet resolve a issue (`<ref>` posicional ou `--issue <n>`), monta o
`ContextPacket` via `readContext()` e imprime o recorte markdown POR PAPEL via
`renderForRole()`. É read-only, não modifica nada.

**Princípio:** o agente nunca precisa saber "o que o GitHub expõe" — ele recebe
o recorte exato pro papel dele. O orquestrador não cola o body da issue na
janela do subagente; o subagente auto-carrega o contexto via
`senescal github check packet #N --role <papel>`.

---

## 10. Como isso se replica `[MOLDE]`

Para portar a integração com GitHub a outro provider (GitLab, Bitbucket,
Azure DevOps):

1. **Transport** (`lib/transport/graphql.mjs`): substituir `gh api graphql` por
   `glab api graphql` (GitLab) ou equivalente. A interface (`execGraphQL`,
   `execGraphQLAsync`, `execREST`, `execRESTAsync`) permanece.
2. **Queries/Mutations** (`queries.mjs`, `mutations.mjs`): reescrever as
   strings GraphQL — o schema do GitLab difere (IssueV2 vs ProjectV2, campos
   diferentes). As funções de paginação (cursor-based) são reutilizáveis.
3. **Facade** (`github.mjs`): renomear para o provider; os consumidores
   (42 em `github/{check,sync,make}`, medição de 2026-12-15) continuam
   importando a facade — a mudança é transparente pra eles.
4. **Auth** (`auth.mjs`): adaptar `requireToken()` à estratégia do provider
   (GitLab usa `GITLAB_TOKEN`; Bitbucket usa app passwords).
5. **Cycle/Journal** (`cycle.mjs`, `journal.mjs`, `markers.mjs`): são **puros**
   — não tocam rede. O formato do marker HTML (`<!-- senescal:journal -->`)
   é agnóstico de provider; a única mudança é o endpoint REST para
   criar/atualizar comentários.
6. **Packet** (`check/packet.mjs`): `readContext()` precisa de adapter para
   o provider; `renderForRole()` é puro, não muda.

**Invariantes a preservar:**
- File-system routing (`check/`, `sync/`, `make/`, `lib/`).
- Plugins importam só a facade (Camada 3), nunca as camadas inferiores.
- Markers HTML invisíveis para idempotência.
- Journal com verify-and-retry bounded (não CAS atômico).
- Auth com cache in-process e fallback para CLI.

---

## 11. Fontes canônicas

| Conceito | Arquivo | Linhas |
|---|---|---|
| Transport GraphQL/REST | `packages/cli/src/github/lib/transport/graphql.mjs` | 319 |
| Queries (leitura, puro) | `packages/cli/src/github/lib/queries.mjs` | 678 |
| Mutations (escrita, retry) | `packages/cli/src/github/lib/mutations.mjs` | ~300 |
| Facade (Camada 3, hotspot) | `packages/cli/src/github/lib/github.mjs` | 723 |
| Auth (resolução de token) | `packages/cli/src/github/lib/auth.mjs` | 194 |
| Cycle (parsing puro) | `packages/cli/src/github/lib/cycle.mjs` | 237 |
| Journal (concorrência) | `packages/cli/src/github/lib/journal.mjs` | 404 |
| Markers (HTML invisível) | `packages/cli/src/github/lib/markers.mjs` | 147 |
| Packet (handoff por papel) | `packages/cli/src/github/check/packet.mjs` | 124 |
| Plano de desacoplamento | `packages/cli/docs/desacoplamento-pragmatico.md` | 260 |

(Tamanhos re-medidos em 2026-12-15; os demais conferem ±1 linha.)

---

## 12. Próximo passo na leitura

- **Vai implementar um novo comando `github sync X`?** Leia este doc +
  `desacoplamento-pragmatico.md` §3 (ordem de execução: folha → raiz).
- **Vai tocar `github.mjs`?** Leia o §5 deste doc (Camada 3) + o passo 2 em
  `desacoplamento-pragmatico.md` §3.
- **Vai adicionar um novo provider?** Leia o §10 (replicação) + o §2 de
  `desacoplamento-pragmatico.md` (princípios: funcional sem classes, port =
  typedef + assert).
- **Só quer entender o ciclo de vida da issue?** Vá direto ao §6 (Cycle) + §7
  (Journal).
