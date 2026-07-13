/**
 * github/lib/cycle.mjs — Parsing puro para `github check cycle <n>`
 *
 * Extrai timeline, durações, verdicts de review e resumo de ciclo a partir
 * do diário (marker prismanage:journal) e comentários de review
 * (marker prismanage:review c<N>).
 *
 * Funções PURAS — sem rede, sem importações de config.
 * Todas as funções aqui são testáveis via fixture.
 *
 * Aceita os 4 formatos de heading (com/sem hora × com/sem ator):
 *   ### YYYY-MM-DD · <stage>
 *   ### YYYY-MM-DD · <stage> · <ator>
 *   ### YYYY-MM-DD HH:MM · <stage>
 *   ### YYYY-MM-DD HH:MM · <stage> · <ator>
 */

// Importa direto de markers.mjs (não de journal.mjs) para preservar a garantia
// documentada acima ("sem rede") — journal.mjs traz sh.mjs (ghCli) na cadeia de
// import; markers.mjs é puro por construção (E1).
import { buildMarker, parseMarker } from './markers.mjs';

// ─── Constantes ───────────────────────────────────────────────────────────────

/**
 * Regex de heading: captura grupos:
 *   [1] date (YYYY-MM-DD)
 *   [2] time (HH:MM) ou undefined
 *   [3] resto após " · " (stage[ · actor])
 */
const HEADING_RE = /^### (\d{4}-\d{2}-\d{2})(?: (\d{2}:\d{2}))? · (.+)$/;

/** Regex do header de review com verdict: captura ciclo e verdict. */
const REVIEW_HEADER_RE = /^## 🔍 Review c(\d+) — pr-reviewer · opus — (\w+)/m;

/** Marker do diário — via markers.mjs (E1), byte-idêntico ao literal anterior. */
const JOURNAL_MARKER = buildMarker('journal');

// ─── Tipos (JSDoc) ────────────────────────────────────────────────────────────

/**
 * @typedef {{ date: string, time: string|null, stage: string, actor: string|null, durationMs: number|null }} JournalEntry
 * @typedef {{ cycle: number, verdict: string }} ReviewCycle
 * @typedef {{ entries: JournalEntry[], reviews: ReviewCycle[], actorCounts: Record<string, number>, fixCycles: number, totalMs: number|null }} CycleSummary
 */

// ─── Helpers internos ─────────────────────────────────────────────────────────

/**
 * Converte "YYYY-MM-DD HH:MM" → timestamp ms, ou null se faltar hora.
 * @param {string} date
 * @param {string|null} time
 * @returns {number|null}
 */
function toTimestamp(date, time) {
  if (!time) return null;
  return new Date(`${date}T${time}:00Z`).getTime();
}

/**
 * Formata duração em ms para string legível ("1h 23m", "45m", "?").
 * @param {number|null} ms
 * @returns {string}
 */
export function formatDuration(ms) {
  if (ms === null) return '?';
  const totalMin = Math.round(ms / 60000);
  const hours = Math.floor(totalMin / 60);
  const mins  = totalMin % 60;
  if (hours > 0) return `${hours}h ${mins}m`;
  return `${mins}m`;
}

// ─── Funções puras exportadas ─────────────────────────────────────────────────

/**
 * Extrai entradas do diário a partir do body do comentário-diário.
 * Retorna array de entradas na ordem em que aparecem.
 *
 * @param {string} journalBody — body completo do comentário com marker prismanage:journal
 * @returns {JournalEntry[]}
 */
export function parseJournalEntries(journalBody) {
  if (!journalBody || !journalBody.includes(JOURNAL_MARKER)) return [];

  const lines = journalBody.split('\n');
  const entries = [];
  let current = null;

  for (const line of lines) {
    const m = HEADING_RE.exec(line.trimEnd());
    if (m) {
      if (current) entries.push(current);
      const [, date, time = null, rest] = m;
      // rest pode ser "stage" ou "stage · actor (possibilidade de multiplos ·)"
      const dotIdx = rest.indexOf(' · ');
      const stage = dotIdx === -1 ? rest.trim() : rest.slice(0, dotIdx).trim();
      const actor = dotIdx === -1 ? null : rest.slice(dotIdx + 3).trim();
      current = { date, time: time ?? null, stage, actor, durationMs: null, _ts: toTimestamp(date, time ?? null) };
    }
    // Ignora corpo das entradas — só precisamos dos headings para timeline/duração
  }
  if (current) entries.push(current);

  // Calcular duração entre entradas consecutivas
  for (let i = 0; i < entries.length - 1; i++) {
    const tsA = entries[i]._ts;
    const tsB = entries[i + 1]._ts;
    if (tsA !== null && tsB !== null) {
      entries[i].durationMs = tsB - tsA;
    }
  }

  // Remove propriedade interna _ts antes de retornar
  return entries.map(({ _ts, ...e }) => e);
}

/**
 * Extrai os ciclos de review a partir da lista de comentários da issue.
 * Identifica comentários com marker `<!-- prismanage:review c<N> -->` e
 * extrai o verdict do header `## 🔍 Review c<N> — pr-reviewer · opus — <verdict>`.
 *
 * @param {Array<{ body: string }>} comments — lista de comentários da issue
 * @returns {ReviewCycle[]}
 */
export function parseReviewCycles(comments) {
  const cycles = [];
  for (const c of comments) {
    if (typeof c.body !== 'string') continue;
    // Reconhece o marcador de review via o util canônico (markers.mjs) — o
    // ciclo é o token cru `c<N>`. NÃO reimplementa regex de marcador (CTX-002).
    const marker = parseMarker('review', c.body);
    const tokMatch = marker?.token ? /^c(\d+)$/.exec(marker.token) : null;
    if (!tokMatch) continue;
    const cycleNum = Number(tokMatch[1]);
    const headerMatch = REVIEW_HEADER_RE.exec(c.body);
    const verdict = headerMatch ? headerMatch[2] : 'unknown';
    cycles.push({ cycle: cycleNum, verdict });
  }
  // Ordena por número de ciclo
  cycles.sort((a, b) => a.cycle - b.cycle);
  return cycles;
}

/**
 * Calcula o resumo do ciclo a partir de entradas do diário + ciclos de review.
 *
 * @param {JournalEntry[]} entries
 * @param {ReviewCycle[]} reviews
 * @returns {CycleSummary}
 */
export function summarizeCycle(entries, reviews) {
  // Contagem por ator (null = sem ator identificado)
  const actorCounts = {};
  let fixCycles = 0;

  for (const e of entries) {
    const key = e.actor ?? '(sem ator)';
    actorCounts[key] = (actorCounts[key] ?? 0) + 1;
    if (/^fix-\d+$/.test(e.stage)) fixCycles++;
  }

  // Tempo total: primeira entrada com hora → última entrada com hora
  const withTs = entries.filter((e) => e.time !== null);
  let totalMs = null;
  if (withTs.length >= 2) {
    const tsFirst = toTimestamp(withTs[0].date, withTs[0].time);
    const tsLast  = toTimestamp(withTs[withTs.length - 1].date, withTs[withTs.length - 1].time);
    if (tsFirst !== null && tsLast !== null) {
      totalMs = tsLast - tsFirst;
    }
  }

  return { entries, reviews, actorCounts, fixCycles, totalMs };
}

/**
 * Formata o resumo do ciclo como saída plana legível (array de linhas).
 *
 * @param {CycleSummary} summary
 * @param {number} issueNumber
 * @returns {string[]}
 */
export function formatCycleSummary(summary, issueNumber) {
  const { entries, reviews, actorCounts, fixCycles, totalMs } = summary;
  const lines = [];

  lines.push(`## Ciclo da issue #${issueNumber}`);
  lines.push('');

  // Timeline
  lines.push('### Timeline');
  if (entries.length === 0) {
    lines.push('  (sem entradas no diário)');
  } else {
    for (const e of entries) {
      const ts = e.time ? `${e.date} ${e.time}` : e.date;
      const actor = e.actor ? ` · ${e.actor}` : '';
      const dur = e.durationMs !== null ? ` → +${formatDuration(e.durationMs)}` : e.time ? '' : ' → ?';
      lines.push(`  ${ts} · ${e.stage}${actor}${dur}`);
    }
  }
  lines.push('');

  // Reviews
  lines.push('### Reviews');
  if (reviews.length === 0) {
    lines.push('  (nenhum ciclo de review)');
  } else {
    for (const r of reviews) {
      lines.push(`  c${r.cycle}: ${r.verdict}`);
    }
  }
  lines.push('');

  // Resumo
  lines.push('### Resumo');
  lines.push(`  Entradas no diário: ${entries.length}`);
  lines.push(`  Ciclos de review:   ${reviews.length}`);
  lines.push(`  Fix cycles:         ${fixCycles}`);
  lines.push(`  Tempo total:        ${formatDuration(totalMs)}`);
  lines.push('');

  // Entradas por ator
  lines.push('### Entradas por ator');
  const sorted = Object.entries(actorCounts).sort((a, b) => b[1] - a[1]);
  if (sorted.length === 0) {
    lines.push('  (nenhuma)');
  } else {
    for (const [actor, count] of sorted) {
      lines.push(`  ${actor}: ${count}`);
    }
  }

  return lines;
}
