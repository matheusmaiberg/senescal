/**
 * lib/context/packet.mjs — ContextPacket: proveniência + frescor + completude.
 *
 * Contrato normalizado que desacopla produtor/consumidor por TIPO (não por string).
 * Camada lib/ cross-domain — PURO: NÃO importa github/lib/*, não faz rede, não
 * toca fs (invariante de camada CTX-017). Toda IO ao GitHub vive em github/lib/*.
 *
 * Camada 0: única dependência interna é lib/cache.mjs (também livre de
 * config/rede/fs) — usada pelo cache do packet por ref (CTX-011).
 */

import { memoizeAsync } from '#lib/cache';

// ─── Vocabulário fechado ──────────────────────────────────────────────────────

/** Classe de proveniência de um item (CTX-003). @type {Readonly<Record<string,string>>} */
export const PROVENANCE = Object.freeze({
  POINTER: 'pointer',                 // path/glob/id EARS — referência resolvível
  FACT: 'fact',                       // corpo da issue / comentário humano
  AGENT_ASSERTION: 'agent-assertion', // diário/review assinado por ator de ACTORS
});

/** Completude de uma seção (CTX-004). @type {Readonly<Record<string,string>>} */
export const COMPLETENESS = Object.freeze({
  AUTHORITATIVE: 'authoritative',
  BEST_EFFORT: 'best-effort',
  MISSING: 'missing',
});

/** Origem de um item — o chamador (readContext) sabe de qual fonte veio. */
export const SOURCE_KIND = Object.freeze({
  ISSUE_BODY: 'issue-body',
  HUMAN_COMMENT: 'human-comment',
  JOURNAL_ENTRY: 'journal-entry',
  REVIEW: 'review',
  EARS_ID: 'ears-id',
  PATH: 'path',
  GLOB: 'glob',
});

/** Verdicts válidos de review (CTX-016) — superset do HEADER_RE de review.mjs. */
export const VERDICTS = Object.freeze(['approve', 'needs_fixes', 'reject']);

const POINTER_KINDS = new Set([SOURCE_KIND.EARS_ID, SOURCE_KIND.PATH, SOURCE_KIND.GLOB]);
const FACT_KINDS = new Set([SOURCE_KIND.ISSUE_BODY, SOURCE_KIND.HUMAN_COMMENT]);
const AGENT_KINDS = new Set([SOURCE_KIND.JOURNAL_ENTRY, SOURCE_KIND.REVIEW]);

/**
 * Deriva a classe de proveniência da FONTE/autor (CTX-003), de forma determinística:
 *   - kind de referência (path/glob/ears-id)      → pointer
 *   - kind humano (issue-body/human-comment)       → fact
 *   - kind de agente (journal-entry/review) COM     → agent-assertion (não-verificado)
 *     `actorRole` (autor ∈ ACTORS, resolvido pelo chamador)
 *   - kind de agente SEM actorRole (humano editou   → fact
 *     o diário à mão)
 *
 * A pertença a ACTORS é injetada via `source.actorRole` — este módulo NUNCA
 * importa github/lib/actors.mjs (invariante de camada CTX-017).
 *
 * @param {{ kind: string, actorRole?: string|null }} source
 * @returns {string} PROVENANCE.*
 * @throws {Error} se `kind` não pertence a SOURCE_KIND
 */
export function classifyProvenance(source) {
  const kind = source?.kind;
  if (POINTER_KINDS.has(kind)) return PROVENANCE.POINTER;
  // `.trim()` normaliza actorRole vazio/whitespace ('' e '   ' → humano editou
  // à mão → fato); só um ator não-vazio marca afirmação-de-agente.
  if (AGENT_KINDS.has(kind)) return source.actorRole?.trim() ? PROVENANCE.AGENT_ASSERTION : PROVENANCE.FACT;
  if (FACT_KINDS.has(kind)) return PROVENANCE.FACT;
  throw new Error(
    `SOURCE_KIND desconhecido: "${kind}". Válidos: ${Object.values(SOURCE_KIND).join(', ')}`,
  );
}

// ─── Item (CTX-003) ────────────────────────────────────────────────────────────

/**
 * @typedef {Object} ContextItem
 * @property {string}  value       — texto/ponteiro já renderizado pelo chamador
 * @property {{ kind: string, actorRole?: string|null, ref?: string }} source
 * @property {string}  provenance  — PROVENANCE.*
 * @property {boolean} verified    — false p/ agent-assertion (CTX-003), true p/ fact/pointer
 * @property {boolean} stale       — TG-05 marca ponteiro morto; default false
 */

/**
 * Constrói um item imutável, derivando proveniência da fonte (CTX-003).
 * @param {{ value: string, source: { kind: string, actorRole?: string|null, ref?: string } }} input
 * @returns {Readonly<ContextItem>}
 */
export function makeItem({ value, source }) {
  const provenance = classifyProvenance(source);
  return Object.freeze({
    value,
    source: Object.freeze({ ...source }),
    provenance,
    verified: provenance !== PROVENANCE.AGENT_ASSERTION,
    stale: false,
  });
}

/**
 * Retorna cópia imutável do item marcada como stale (TG-05 usa isto — ponteiro
 * que não resolve mais). Só faz sentido para PROVENANCE.POINTER, mas não impõe
 * (o chamador é quem valida resolução).
 * @param {Readonly<ContextItem>} item
 * @returns {Readonly<ContextItem>}
 */
export function markStale(item) {
  return Object.freeze({ ...item, stale: true });
}

// ─── Seção + completude (CTX-004) ──────────────────────────────────────────────

/**
 * @typedef {Object} ContextSection
 * @property {string} name
 * @property {string} completeness  — COMPLETENESS.*
 * @property {ReadonlyArray<Readonly<ContextItem>>} items
 */

/**
 * Constrói uma seção. A completude é OBRIGATÓRIA e validada (CTX-004): é
 * impossível montar uma seção sem declarar se ela é authoritative/best-effort/missing.
 * @param {{ name: string, items?: Array<Readonly<ContextItem>>, completeness: string }} input
 * @returns {Readonly<ContextSection>}
 * @throws {Error} se name ausente ou completeness ausente/inválida
 */
export function makeSection({ name, items = [], completeness }) {
  if (!name) throw new Error('makeSection: `name` é obrigatório');
  if (!Object.values(COMPLETENESS).includes(completeness)) {
    throw new Error(
      `makeSection("${name}"): completeness obrigatória e válida ` +
        `(${Object.values(COMPLETENESS).join(' | ')}); recebido: ${completeness}`,
    );
  }
  return Object.freeze({ name, completeness, items: Object.freeze([...items]) });
}

/**
 * Mapeia o resultado de uma fonte (Promise.allSettled) para completude (CTX-004).
 * Usado por readContext (TG-04) para degradar por seção em vez de mentir:
 *   - rejeitada OU resolvida vazia → missing
 *   - resolvida mas com sub-fonte falha (degraded) → best-effort
 *   - resolvida cheia → authoritative
 * @param {{ status: 'fulfilled'|'rejected', empty?: boolean, degraded?: boolean }} r
 * @returns {string} COMPLETENESS.*
 */
export function deriveCompleteness({ status, empty = false, degraded = false }) {
  // Status desconhecido/typo NUNCA cai no ramo otimista (authoritative): isso
  // "mentiria" sobre a completude (CTX-004). Falha alto — o chamador só passa
  // resultados de Promise.allSettled, então qualquer outro valor é bug.
  if (status !== 'fulfilled' && status !== 'rejected') {
    throw new Error(`deriveCompleteness: status inválido "${status}" (esperado 'fulfilled' | 'rejected')`);
  }
  if (status === 'rejected' || empty) return COMPLETENESS.MISSING;
  return degraded ? COMPLETENESS.BEST_EFFORT : COMPLETENESS.AUTHORITATIVE;
}

// ─── Packet + frescor (CTX-005) + agregados ────────────────────────────────────

/**
 * @typedef {Object} ContextPacket
 * @property {string} ref          — ex.: 'owner/repo#47' (carimbo de frescor por ref)
 * @property {string} generatedAt  — ISO-8601 UTC (CTX-005)
 * @property {string|null} etag    — etag opcional da fonte por ref (CTX-005)
 * @property {ReadonlyArray<Readonly<ContextSection>>} sections
 * @property {ReadonlyArray<Readonly<{verdict:string,cycle:number,ref:string|null}>>} verdicts
 */

/**
 * Monta o ContextPacket. Valida que cada seção tem completude (defesa contra
 * seção montada à mão sem makeSection — CTX-004) e carimba a geração (CTX-005).
 * @param {{ ref: string, sections?: Array<Readonly<ContextSection>>,
 *           generatedAt?: string, etag?: string|null,
 *           verdicts?: Array<Readonly<object>> }} input
 * @returns {Readonly<ContextPacket>}
 * @throws {Error} se ref ausente ou alguma seção sem completude válida
 */
export function makeContextPacket({ ref, sections = [], generatedAt, etag = null, verdicts = [] }) {
  if (!ref) {
    throw new Error('makeContextPacket: `ref` é obrigatório (carimbo de frescor por ref — CTX-005)');
  }
  // Um generatedAt explícito e não-parseável derrotaria silenciosamente a
  // detecção de staleness (packetAgeMs→NaN, NaN>maxAgeMs→false = sempre-fresco).
  // Falha alto na construção em vez de mentir sobre frescor (CTX-005).
  if (generatedAt !== undefined && Number.isNaN(Date.parse(generatedAt))) {
    throw new Error(`makeContextPacket: generatedAt inválido "${generatedAt}" — deve ser ISO-8601 parseável (CTX-005)`);
  }
  for (const s of sections) {
    if (!s || !Object.values(COMPLETENESS).includes(s.completeness)) {
      throw new Error('makeContextPacket: toda seção precisa de completude válida — use makeSection() (CTX-004)');
    }
  }
  return Object.freeze({
    ref,
    generatedAt: generatedAt ?? new Date().toISOString(),
    etag,
    sections: Object.freeze([...sections]),
    verdicts: Object.freeze([...verdicts]),
  });
}

/** Idade do packet em ms (CTX-005) — o consumidor compara com o próprio limiar. */
export function packetAgeMs(packet, now = Date.now()) {
  return now - Date.parse(packet.generatedAt);
}

/** true se o packet passou de `maxAgeMs` (staleness — decisão do consumidor). */
export function isStalePacket(packet, { maxAgeMs, now = Date.now() } = {}) {
  if (!Number.isFinite(maxAgeMs)) throw new Error('isStalePacket: `maxAgeMs` (número) obrigatório');
  return packetAgeMs(packet, now) > maxAgeMs;
}

/** true só se TODAS as seções são authoritative — impede tratar meio-vazio como completo. */
export function isComplete(packet) {
  return packet.sections.length > 0
    && packet.sections.every((s) => s.completeness === COMPLETENESS.AUTHORITATIVE);
}

// ─── Verdict legível por máquina (CTX-016) ─────────────────────────────────────

/**
 * Constrói o registro de verdict legível por máquina do packet (CTX-016).
 * Apenas EXPÕE o sinal (parseado do HEADER_RE pelo leitor, TG-13). Consumir o
 * loop de feedback (medir se o briefing ajudou) está FORA DE ESCOPO.
 * @param {{ verdict: string, cycle: number, ref?: string|null }} input
 * @returns {Readonly<{verdict:string,cycle:number,ref:string|null}>}
 * @throws {Error} se verdict fora de VERDICTS ou cycle não-inteiro ≥ 1
 */
export function makeVerdict({ verdict, cycle, ref = null }) {
  if (!VERDICTS.includes(verdict)) {
    throw new Error(`verdict inválido: "${verdict}". Válidos: ${VERDICTS.join(' | ')}`);
  }
  if (!Number.isInteger(cycle) || cycle < 1) {
    throw new Error(`verdict.cycle deve ser inteiro ≥ 1; recebido: ${cycle}`);
  }
  return Object.freeze({ verdict, cycle, ref });
}

// ─── Cache do packet por ref (CTX-011) ────────────────────────────────────────

/**
 * TTL padrão do cache de packet por ref (CTX-011) — curto DE PROPÓSITO: cobre
 * o fan-out de N agentes em rajada sobre a MESMA ref (segundos), sem servir
 * packet velho entre estágios do pipeline (journal/review acumulam comentários
 * durante o ciclo). O frescor real segue legível via generatedAt/isStalePacket
 * (CTX-005) — o cache NUNCA re-carimba o packet.
 */
export const PACKET_CACHE_TTL_MS = 30_000;

/**
 * Memoiza um builder assíncrono de packet por `ref` sobre o cache in-process
 * existente (lib/cache.mjs — CTX-011). N chamadas com a MESMA ref dentro do
 * TTL → 1 única montagem (o MESMO packet congelado; chamadas concorrentes
 * compartilham a Promise em voo). Invalidação: expiração do TTL, `--refresh`
 * (bypass global do cache.mjs) e clearCache() (testes). Rejeição não fica no
 * cache (cache.mjs deleta a entrada no erro — retry permitido).
 *
 * Escopo IN-PROCESS: processos CLI distintos não compartilham cache (fora de
 * escopo do CTX-011 — o fan-out real acontece dentro de um processo).
 *
 * @template {(ref: string) => Promise<Readonly<ContextPacket>>} T
 * @param {T} buildPacket — função NOMEADA (fn.name compõe a chave no cache.mjs;
 *   builders anônimos colidiriam todos na mesma entrada)
 * @param {{ ttlMs?: number }} [opts]
 * @returns {T}
 * @throws {Error} se buildPacket não for função nomeada
 */
export function memoizePacketByRef(buildPacket, { ttlMs = PACKET_CACHE_TTL_MS } = {}) {
  if (typeof buildPacket !== 'function' || !buildPacket.name) {
    throw new Error(
      'memoizePacketByRef: buildPacket deve ser uma função NOMEADA — '
        + 'fn.name compõe a chave do cache (builders anônimos colidiriam na mesma entrada)',
    );
  }
  return memoizeAsync(buildPacket, { ttlMs, keyFn: (ref) => String(ref) });
}
