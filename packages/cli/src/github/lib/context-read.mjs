/**
 * github/lib/context-read.mjs — readContext(ref): montagem degradável do ContextPacket
 *
 * Junta body + journal + reviews + spec de UMA issue (`ref` = "owner/repo#123")
 * via `Promise.allSettled` (nunca `Promise.all` — a falha de uma fonte, ex.:
 * rate-limit do GitHub, não pode derrubar as outras). Cada fonte vira UMA seção
 * do packet (TG-02, lib/context/packet.mjs); a completude da seção é derivada
 * do resultado real do settle (`deriveCompleteness`) — nunca hardcoded como
 * `authoritative` quando a fonte falhou (CTX-007).
 *
 * Camada 2 (como journal.mjs): recebe `ref` como parâmetro, não importa config.mjs.
 * O gateway (último parâmetro, com default real via `execRESTAsync`) é o seam
 * injetável para testar sem rede — mesmo padrão do gateway de journal.mjs.
 *
 * `sync/review.mjs` (Camada 4) NÃO é importado aqui: seria import circular
 * quando TG-13 fizer o reviewer escrever via Context Layer (review → context-read
 * → review). Por isso o header de review é reconhecido por uma regex local
 * (superset, mesmo formato de `HEADER_RE`), duplicada através da fronteira de
 * camada — precedente já existe em `cycle.mjs` (REVIEW_HEADER_RE local).
 */

import { parseMarker } from './markers.mjs';
import { parseJournalEntries } from './cycle.mjs';
import { execRESTAsync } from './transport/graphql.mjs';
import {
  makeContextPacket,
  makeSection,
  makeItem,
  deriveCompleteness,
  makeVerdict,
  SOURCE_KIND,
  memoizePacketByRef,
} from '../../lib/context/packet.mjs';

// ─── Parsing de ref ─────────────────────────────────────────────────────────────

const REF_RE = /^([^/]+)\/([^#]+)#(\d+)$/;

/**
 * Faz parse de `ref` no formato "owner/repo#123" (mesmo formato do campo
 * `ContextPacket.ref` — carimbo de frescor por ref, CTX-005).
 * @param {string} ref
 * @returns {{ owner: string, repo: string, issueNumber: number }}
 * @throws {Error} se `ref` não casar o formato "owner/repo#N"
 */
export function parseRef(ref) {
  const m = REF_RE.exec(String(ref ?? ''));
  if (!m) {
    throw new Error(`readContext: ref inválido "${ref}" — formato esperado "owner/repo#123"`);
  }
  return { owner: m[1], repo: m[2], issueNumber: Number(m[3]) };
}

// ─── Extratores puros (testáveis sem rede) ─────────────────────────────────────

/**
 * Extrai bullets `- <label>: <path>` da seção `## Spec` do body de uma issue
 * (formato emitido por `make/issues-from-spec.mjs`). Só a seção `## Spec` é
 * varrida — encerra no próximo heading nível 1-6.
 * @param {string} body
 * @returns {Array<{ label: string, path: string }>}
 */
export function extractSpecPointers(body) {
  const lines = (body ?? '').split(/\r?\n/);
  const headingIdx = lines.findIndex((l) => /^##\s+Spec\s*$/i.test(l.trim()));
  if (headingIdx === -1) return [];

  const pointers = [];
  for (let i = headingIdx + 1; i < lines.length && !/^#{1,6}\s/.test(lines[i]); i++) {
    const m = /^-\s*([^:]+):\s*(\S+)\s*$/.exec(lines[i].trim());
    if (m) pointers.push({ label: m[1].trim(), path: m[2].trim() });
  }
  return pointers;
}

/**
 * Extrai entradas do diário de uma lista de comentários — reusa
 * `parseJournalEntries` (cycle.mjs, já ignora comentários sem o marker).
 * @param {Array<{ body?: string, html_url?: string }>} comments
 * @returns {Array<{ date: string, time: string|null, stage: string, actor: string|null, url: string|null }>}
 */
export function extractJournalItems(comments) {
  const items = [];
  for (const c of comments ?? []) {
    if (typeof c.body !== 'string') continue;
    for (const entry of parseJournalEntries(c.body)) {
      items.push({ ...entry, url: c.html_url ?? null });
    }
  }
  return items;
}

// Duplicado (não importado) de sync/review.mjs#HEADER_RE — ver nota de camada
// no topo do arquivo. Mesmo formato superset: casa qualquer assinatura.
const REVIEW_HEADER_RE = /^## 🔍 Review c(\d+) — (.+) — (approve|needs_fixes|reject)\b/;

/**
 * Extrai reviews assinados (`<!-- prismanage:review c<N> -->`) de uma lista de
 * comentários. Marcador reconhecido via `parseMarker` (CTX-002 — sem regex de
 * marcador reimplementada); só o header/verdict usa a regex local acima.
 * Comentário com marker mas header não-parseável OU ciclo < 1 é descartado
 * (conservador: nunca inventa verdict de um dado corrompido — alinhado ao
 * contrato de `makeVerdict`, que exige `cycle` inteiro ≥ 1).
 * @param {Array<{ body?: string, html_url?: string }>} comments
 * @returns {Array<{ cycle: number, verdict: string, signature: string, url: string|null }>}
 */
export function extractReviewItems(comments) {
  const items = [];
  for (const c of comments ?? []) {
    if (typeof c.body !== 'string') continue;
    const marker = parseMarker('review', c.body);
    const tokMatch = marker?.token ? /^c(\d+)$/.exec(marker.token) : null;
    if (!tokMatch) continue;
    const cycle = Number(tokMatch[1]);
    if (cycle < 1) continue;
    const headerMatch = REVIEW_HEADER_RE.exec(c.body);
    if (!headerMatch) continue;
    const [, , signature, verdict] = headerMatch;
    items.push({ cycle, verdict, signature, url: c.html_url ?? null });
  }
  items.sort((a, b) => a.cycle - b.cycle);
  return items;
}

// ─── Gateway real (default) — seam injetável, mesmo padrão de journal.mjs ─────

/**
 * Gateway de produção: 4 fontes independentes (body/journal/reviews/spec),
 * cada uma um `Promise.allSettled` slot próprio — a falha de uma NUNCA
 * impede a montagem das outras (CTX-007). `fetchBody`/`fetchSpec` e
 * `fetchJournal`/`fetchReviews` compartilham a MESMA chamada de rede
 * internamente (memoizada por closure) só para evitar round-trips duplicados
 * no caminho feliz — o cache por ref (TG-09/CTX-011) vive em readContext via
 * memoizePacketByRef.
 * @param {string} owner
 * @param {string} repo
 * @param {number} issueNumber
 * @returns {{ fetchBody: () => Promise<string>, fetchJournal: () => Promise<Array<object>>,
 *             fetchReviews: () => Promise<Array<object>>, fetchSpec: () => Promise<Array<object>> }}
 */
function defaultGateway(owner, repo, issueNumber) {
  const issuePath = `repos/${owner}/${repo}/issues/${issueNumber}`;

  let issuePromise = null;
  const fetchIssue = () => {
    if (!issuePromise) {
      issuePromise = execRESTAsync(issuePath, { paginate: false }).then((rows) => rows?.[0] ?? {});
    }
    return issuePromise;
  };

  let commentsPromise = null;
  const fetchComments = () => {
    if (!commentsPromise) {
      commentsPromise = execRESTAsync(`${issuePath}/comments`);
    }
    return commentsPromise;
  };

  return {
    fetchBody: async () => (await fetchIssue()).body ?? '',
    fetchSpec: async () => extractSpecPointers((await fetchIssue()).body ?? ''),
    fetchJournal: async () => extractJournalItems(await fetchComments()),
    fetchReviews: async () => extractReviewItems(await fetchComments()),
  };
}

function defaultGatewayForRef(ref) {
  const { owner, repo, issueNumber } = parseRef(ref);
  return defaultGateway(owner, repo, issueNumber);
}

// ─── Montagem de seções a partir do settle ─────────────────────────────────────

// `Promise.resolve().then(fn)` garante que uma exceção SÍNCRONA de um fetcher
// (gateway malformado/teste) também vira rejeição no allSettled, em vez de
// derrubar readContext inteiro antes mesmo do Promise.allSettled rodar — a
// mesma garantia de "uma fonte não derruba as outras" (CTX-007) cobre também
// esse caso.
function settleSource(fn) {
  return Promise.resolve().then(fn);
}

/**
 * Constrói uma seção a partir do resultado de `Promise.allSettled` + dos items
 * já derivados (quando fulfilled). Núcleo do CTX-007: a completude vem SEMPRE
 * de `deriveCompleteness`, nunca hardcoded — impossível marcar `authoritative`
 * quando `result.status === 'rejected'`.
 * @param {string} name
 * @param {PromiseSettledResult<unknown>} result
 * @param {(value: unknown) => Array<Readonly<object>>} toItems
 */
function buildSection(name, result, toItems) {
  if (result.status === 'rejected') {
    return makeSection({ name, completeness: deriveCompleteness({ status: 'rejected' }) });
  }
  const items = toItems(result.value);
  return makeSection({
    name,
    items,
    completeness: deriveCompleteness({ status: 'fulfilled', empty: items.length === 0 }),
  });
}

/** Seção "reviews" vazia/indisponível (fonte rejeitada OU dado corrompido) — sem verdicts. */
function missingReviewsOutcome() {
  return {
    section: makeSection({ name: 'reviews', completeness: deriveCompleteness({ status: 'rejected' }) }),
    verdicts: [],
  };
}

/**
 * Constrói a seção "reviews" + os `verdicts` (CTX-016) juntos, na MESMA
 * passada — um review corrompido (ex.: `cycle < 1`, que `makeVerdict` rejeita)
 * não pode escapar do `Promise.allSettled` e derrubar o `readContext` inteiro
 * (era o bug: o `.map(makeVerdict)` rodava fora de qualquer try/catch). Aqui
 * qualquer falha de construção degrada a seção INTEIRA como se a fonte tivesse
 * falhado — nunca inventa verdicts parciais de um lote não-confiável.
 * `extractReviewItems` já filtra `cycle < 1` no caminho de produção; este
 * guard é defesa em profundidade para gateways/dados injetados diretamente.
 * @param {PromiseSettledResult<Array<{cycle:number,verdict:string,signature:string,url?:string|null}>>} result
 * @param {string} ref — packet.ref, propagado para cada verdict
 */
function buildReviewsOutcome(result, ref) {
  if (result.status === 'rejected') return missingReviewsOutcome();

  try {
    const reviews = result.value ?? [];
    const items = reviews.map((r) => {
      const source = { kind: SOURCE_KIND.REVIEW, actorRole: r.signature };
      if (r.url) source.ref = r.url;
      return makeItem({ value: `c${r.cycle} — ${r.signature} — ${r.verdict}`, source });
    });
    const verdicts = reviews.map((r) => makeVerdict({ verdict: r.verdict, cycle: r.cycle, ref }));
    const section = makeSection({
      name: 'reviews',
      items,
      completeness: deriveCompleteness({ status: 'fulfilled', empty: items.length === 0 }),
    });
    return { section, verdicts };
  } catch {
    return missingReviewsOutcome();
  }
}

// ─── readContext ────────────────────────────────────────────────────────────────

/**
 * Monta o `ContextPacket` de uma issue a partir de body + journal + reviews +
 * spec, tolerante a falha por fonte (CTX-007). Cada fonte é um slot próprio de
 * `Promise.allSettled`: a falha de uma (rate-limit, rede) degrada SÓ a seção
 * correspondente para `best-effort`/`missing` — as demais seguem intactas.
 *
 * @param {string} ref — "owner/repo#123" (vira `packet.ref` — CTX-005)
 * @param {{ fetchBody: () => Promise<string>, fetchJournal: () => Promise<Array<object>>,
 *           fetchReviews: () => Promise<Array<object>>, fetchSpec: () => Promise<Array<object>> }}
 *   gateway — fonte de dados (fake em teste, `defaultGatewayForRef` em produção).
 * @returns {Promise<Readonly<import('../../lib/context/packet.mjs').ContextPacket>>}
 */
async function buildContextPacket(ref, gateway) {
  const [bodyResult, journalResult, reviewsResult, specResult] = await Promise.allSettled([
    settleSource(() => gateway.fetchBody()),
    settleSource(() => gateway.fetchJournal()),
    settleSource(() => gateway.fetchReviews()),
    settleSource(() => gateway.fetchSpec()),
  ]);

  const bodySection = buildSection('body', bodyResult, (body) => {
    const text = typeof body === 'string' ? body : '';
    return text.trim() ? [makeItem({ value: text, source: { kind: SOURCE_KIND.ISSUE_BODY } })] : [];
  });

  const journalSection = buildSection('journal', journalResult, (entries) =>
    (entries ?? []).map((e) => {
      const source = { kind: SOURCE_KIND.JOURNAL_ENTRY, actorRole: e.actor ?? null };
      if (e.url) source.ref = e.url;
      const label = e.time ? `${e.date} ${e.time}` : e.date;
      return makeItem({ value: `${label} · ${e.stage}`, source });
    }));

  const specSection = buildSection('spec', specResult, (pointers) =>
    (pointers ?? []).map((p) => makeItem({ value: p.path, source: { kind: SOURCE_KIND.PATH, ref: p.path } })));

  // Seção "reviews" + verdicts (CTX-016) construídos JUNTOS e sob guarda: um
  // review corrompido (cycle < 1, etc.) degrada só esta seção — nunca derruba
  // o packet inteiro (ver buildReviewsOutcome).
  const { section: reviewsSection, verdicts } = buildReviewsOutcome(reviewsResult, ref);

  return makeContextPacket({
    ref,
    sections: [bodySection, journalSection, reviewsSection, specSection],
    verdicts,
  });
}

// TG-09/CTX-011: cache in-process do packet por ref — SÓ o caminho de produção
// (gateway default). Gateway INJETADO é seam de teste/transporte custom e nunca
// passa pelo cache: a chave é só o ref; cachear com gateway injetado devolveria
// packet montado por OUTRO gateway. Ref inválido rejeita DENTRO do builder
// (defaultGatewayForRef lança → rejeição) e NÃO fica cacheado (cache.mjs deleta
// a entrada no erro).
const buildDefaultPacket = memoizePacketByRef(async function buildDefaultPacket(ref) {
  return buildContextPacket(ref, defaultGatewayForRef(ref));
});

export async function readContext(ref, gateway) {
  if (gateway !== undefined) return buildContextPacket(ref, gateway);
  return buildDefaultPacket(ref);
}
