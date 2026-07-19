/**
 * agent/lib/checkpoint.mjs — CheckpointStore (TG-01, issue #175, auto-compact/f1).
 *
 * Adapter de I/O puro para o checkpoint estruturado de uma issue: um snapshot
 * markdown do que um spoke (papel/persona) estava fazendo, salvo ANTES de
 * compactar/`/clear`/trocar de issue (D-AX1..3 da spec `docs/especificacoes/
 * auto-compact/`). Preserva o essencial do contexto — não é um log (ver
 * mailbox.mjs para isso), é um SNAPSHOT: cada `writeCheckpoint` substitui o
 * arquivo inteiro.
 *
 * Arquivo: `.prismanage/agent-comms/<spoke>-context-<issue>.md` — MESMO
 * diretório gitignorado dos mailboxes (`agent-comms/`, já ignorado pela
 * #173), âncora SEMPRE a worktree PRINCIPAL (`mainWorktreePath`) — mesmo
 * raciocínio de ./mailbox.mjs e ./state.mjs: hub e spokes rodam em worktrees
 * físicas diferentes, então o checkpoint precisa viver num lugar que todos
 * enxerguem.
 *
 * Formato (seções fixas, parse trivial — sem parser de markdown genérico):
 *   # Checkpoint — <spoke> — issue #<N>
 *   atualizado: <ISO>
 *   ## Estado pipeline
 *   ## Arquivos tocados
 *   ## Decisões relevantes
 *   ## Próxima ação
 *   ## Mailbox pendente
 *
 * ISP (AC do TG-01): este módulo só conhece a âncora de path (mainWorktreePath)
 * — nenhuma lógica de git/worktree/pipeline mora aqui. O plugin
 * `agent/sync/checkpoint.mjs` é quem compõe isto com mailbox.mjs/resolver.mjs.
 * DRY: reusa `validateSpokeName` de ./mailbox.mjs em vez de duplicar a regra.
 *
 * First run / leitura pura (AX-003): `readCheckpoint` devolve `null` quando o
 * arquivo ainda não existe, SEM criar nada — mesma garantia de state.mjs
 * (leitura nunca é efeito colateral).
 */

import fs from 'node:fs';
import path from 'node:path';
import { mainWorktreePath } from './worktree.mjs';
import { validateSpokeName } from './mailbox.mjs';
// DRY (review c1, E2a): normalização de issue-ref numa fonte única.
import { requireIssueNumber } from '#lib/issue-ref';

const COMMS_DIRNAME = 'agent-comms';
const CONTEXT_INFIX = '-context-';
const CONTEXT_EXT = '.md';

/** Seções fixas do checkpoint, na ordem em que aparecem no arquivo. */
const SECTIONS = [
  { key: 'pipelineState', heading: 'Estado pipeline' },
  { key: 'filesTouched', heading: 'Arquivos tocados' },
  { key: 'decisions', heading: 'Decisões relevantes' },
  { key: 'nextAction', heading: 'Próxima ação' },
  { key: 'mailboxPending', heading: 'Mailbox pendente' },
];

function assertSpoke(spoke) {
  const err = validateSpokeName(spoke);
  if (err) throw new Error(err);
}

// ─── Escape de headings embutidos no corpo (review c1, E1) ──────────────────
// Round-trip FIEL: uma linha de corpo começando com `##` (inclui `###`, `####`…)
// é escapada com `\` no write e des-escapada no read; linha que já começa com
// `\##`/`\\##`… ganha mais um `\` (nesting — o unescape remove exatamente um).
// Sem isto, `decisions: 'x\n## Próxima ação\ny'` truncaria o parse em silêncio
// — o pior modo de falha para um snapshot de reidratação (AX-001..003).
// Defesa em profundidade: o parse TAMBÉM usa whitelist dos 5 headings fixos
// (HEADING_LINE_RE), então mesmo um arquivo editado à mão sem escape só quebra
// se a linha injetada for idêntica a um heading canônico.

function escapeEmbeddedHeadings(text) {
  return text
    .split('\n')
    .map((line) => (/^\\*##/.test(line) ? `\\${line}` : line))
    .join('\n');
}

function unescapeEmbeddedHeadings(text) {
  return text
    .split('\n')
    .map((line) => (/^\\+##/.test(line) ? line.slice(1) : line))
    .join('\n');
}

// Fronteira de seção no parse: SÓ os 5 headings canônicos (whitelist), nunca
// um `## qualquer` genérico. `\r?$` tolera CRLF; grupo captura o nome exato.
const HEADING_LINE_RE = new RegExp(
  `^## (${SECTIONS.map((s) => s.heading).join('|')})\\r?$`,
  'gm',
);

/** Diretório raiz dos checkpoints (mesmo dir dos mailboxes): `<worktree-principal>/.prismanage/agent-comms/`. */
export function checkpointsDir(ctx) {
  return path.join(mainWorktreePath(ctx), '.prismanage', COMMS_DIRNAME);
}

/**
 * Caminho do checkpoint de um spoke/issue. Valida spoke e issue (nunca deixa
 * um nome inválido virar path traversal via filename) — não garante que o
 * arquivo exista.
 * @param {object} ctx
 * @param {string} spoke
 * @param {string|number} issue
 * @returns {string}
 */
export function checkpointPath(ctx, spoke, issue) {
  assertSpoke(spoke);
  const issueNumber = requireIssueNumber(issue, 'checkpoint');
  return path.join(checkpointsDir(ctx), `${spoke}${CONTEXT_INFIX}${issueNumber}${CONTEXT_EXT}`);
}

function sectionBody(value) {
  if (value == null) return '';
  const text = Array.isArray(value)
    ? value.map((v) => `- ${String(v).trim()}`).join('\n')
    : String(value).trim();
  return escapeEmbeddedHeadings(text);
}

/**
 * Grava (SUBSTITUI) o checkpoint inteiro de um spoke/issue — snapshot, não
 * log. Cria `.prismanage/agent-comms/` se faltar. Escrita atômica (tmp+rename),
 * mesmo padrão de agent/lib/state.mjs.
 *
 * @param {object} ctx
 * @param {string} spoke
 * @param {string|number} issue
 * @param {{ pipelineState?: string, filesTouched?: string|string[],
 *           decisions?: string, nextAction?: string,
 *           mailboxPending?: string|string[] }} [sections]
 * @returns {string} caminho absoluto do arquivo gravado
 */
export function writeCheckpoint(ctx, spoke, issue, sections = {}) {
  assertSpoke(spoke);
  const issueNumber = requireIssueNumber(issue, 'checkpoint');
  const file = checkpointPath(ctx, spoke, issueNumber);
  fs.mkdirSync(path.dirname(file), { recursive: true });

  const updated = new Date().toISOString();
  const lines = [`# Checkpoint — ${spoke} — issue #${issueNumber}`, `atualizado: ${updated}`];
  for (const { key, heading } of SECTIONS) {
    lines.push('', `## ${heading}`, '', sectionBody(sections[key]));
  }
  const content = `${lines.join('\n').replace(/\n+$/, '')}\n`;

  const tmp = `${file}.tmp`;
  fs.writeFileSync(tmp, content, 'utf-8');
  fs.renameSync(tmp, file);
  return file;
}

/**
 * Parseia os blocos `## <heading canônico>\n<corpo>` em `{ <key>: <corpo> }`.
 * Fronteiras SÓ nos 5 headings da whitelist (review c1, E1) — `## qualquer`
 * embutido num corpo fica DENTRO da seção; escapes `\##` são revertidos.
 */
function parseSections(raw) {
  const byHeading = {};
  const matches = [...raw.matchAll(HEADING_LINE_RE)];
  for (let i = 0; i < matches.length; i += 1) {
    const heading = matches[i][1];
    const start = matches[i].index + matches[i][0].length;
    const end = i + 1 < matches.length ? matches[i + 1].index : raw.length;
    byHeading[heading] = unescapeEmbeddedHeadings(raw.slice(start, end).trim());
  }
  const sections = {};
  for (const { key, heading } of SECTIONS) {
    sections[key] = byHeading[heading] ?? '';
  }
  return sections;
}

/**
 * Lê o checkpoint de um spoke/issue. LEITURA PURA — nunca cria o arquivo
 * (AX-003, first-run sem efeito colateral). `null` se o checkpoint não existir.
 *
 * @param {object} ctx
 * @param {string} spoke
 * @param {string|number} issue
 * @returns {{ updated: string|null, sections: Record<string, string> }|null}
 */
export function readCheckpoint(ctx, spoke, issue) {
  assertSpoke(spoke);
  const issueNumber = requireIssueNumber(issue, 'checkpoint');
  const file = checkpointPath(ctx, spoke, issueNumber);
  if (!fs.existsSync(file)) return null;

  const raw = fs.readFileSync(file, 'utf-8');
  const updatedMatch = raw.match(/^atualizado:\s*(.+)$/m);
  return {
    updated: updatedMatch ? updatedMatch[1].trim() : null,
    sections: parseSections(raw),
  };
}

/**
 * Lista os números de issue com checkpoint gravado para um spoke, em ordem
 * crescente. Diretório inexistente devolve `[]` (nunca lança).
 * @param {object} ctx
 * @param {string} spoke
 * @returns {number[]}
 */
export function listCheckpoints(ctx, spoke) {
  assertSpoke(spoke);
  const dir = checkpointsDir(ctx);
  if (!fs.existsSync(dir)) return [];
  const prefix = `${spoke}${CONTEXT_INFIX}`;
  return fs.readdirSync(dir)
    .filter((f) => f.startsWith(prefix) && f.endsWith(CONTEXT_EXT))
    .map((f) => Number(f.slice(prefix.length, -CONTEXT_EXT.length)))
    .filter((n) => Number.isInteger(n) && n > 0)
    .sort((a, b) => a - b);
}

/**
 * Checkpoint mais recente de um spoke (por timestamp `atualizado:`, não pelo
 * maior número de issue — uma issue antiga pode ter sido tocada por último).
 * `null` se o spoke não tiver nenhum checkpoint.
 * @param {object} ctx
 * @param {string} spoke
 * @returns {{ issue: number, updated: string|null, sections: Record<string, string> }|null}
 */
export function latestCheckpoint(ctx, spoke) {
  let best = null;
  for (const issueNumber of listCheckpoints(ctx, spoke)) {
    const checkpoint = readCheckpoint(ctx, spoke, issueNumber);
    if (!checkpoint) continue;
    if (!best || (checkpoint.updated ?? '') > (best.updated ?? '')) {
      best = { issue: issueNumber, ...checkpoint };
    }
  }
  return best;
}
