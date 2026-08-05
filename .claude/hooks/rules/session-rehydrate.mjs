/**
 * rules/session-rehydrate.mjs — Re-injeta estado após /clear ou /compact.
 *
 * Roda em SessionStart quando source === 'clear' ou 'compact'. Re-injeta
 * ponteiros (estado + roster de agentes + fila global) para o agente saber
 * onde parou SEM custar 150k de contexto.
 *
 * Escopo:
 *   - Orchestrator (master/detached): injeta fila global
 *   - Thread (agent/N, feat/issue-N): só injeta estado DELE (branch-scoped)
 *
 * Também anuncia recursos novos em .claude/ (agents/skills/commands/hooks)
 * na 1ª vez ou quando há novidade.
 */

import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { hint } from '../actions/hint.mjs';
import { currentBranch } from '../conditions/git-state.mjs';

const HOOK_FILE = fileURLToPath(import.meta.url);
// Sobe de rules/ → hooks/ → .claude/ (2 níveis, não 1)
const CLAUDE_DIR = path.resolve(path.dirname(HOOK_FILE), '..', '..');

// Tipos de recurso escaneados
const RESOURCE_TYPES = [
  { type: 'agent', rel: 'agents', ext: '.md' },
  { type: 'skill', rel: 'skills', ext: '.md' },
  { type: 'command', rel: 'commands', ext: '.md' },
  { type: 'hook', rel: 'hooks', ext: '.mjs' },
];
const SEEN_REL = '.agent-seen.json';

/** Extrai `name:` do frontmatter. */
function extractName(filePath, fallback) {
  try {
    const m = fs.readFileSync(filePath, 'utf8').match(/^name:\s*(.+)$/m);
    if (m) return m[1].trim();
  } catch { /* fall through */ }
  return fallback;
}

/** Escaneia CLAUDE_DIR e devolve [{type, id}]. */
function scanResources() {
  const out = [];
  for (const { type, rel, ext } of RESOURCE_TYPES) {
    const dir = path.join(CLAUDE_DIR, rel);
    let files;
    try { files = fs.readdirSync(dir); } catch { continue; }
    for (const f of files) {
      if (!f.endsWith(ext)) continue;
      const full = path.join(dir, f);
      const stem = f.slice(0, -ext.length);
      const id = type === 'hook' ? stem : extractName(full, stem);
      out.push({ type, id });
    }
  }
  return out;
}

/** Detecta recursos novos. */
function detectNewResources() {
  try {
    const resources = scanResources();
    const seenFile = path.join(CLAUDE_DIR, SEEN_REL);
    let seen = [];
    try { seen = JSON.parse(fs.readFileSync(seenFile, 'utf8')); } catch { seen = []; }
    if (!Array.isArray(seen)) seen = [];
    const seenSet = new Set(seen.filter((x) => typeof x === 'string'));
    const fresh = resources.filter((r) => !seenSet.has(r.type + ':' + r.id));
    if (!fresh.length) return '';
    const updated = new Set([...seen, ...fresh.map((r) => r.type + ':' + r.id)]);
    try { fs.writeFileSync(seenFile, JSON.stringify([...updated].sort(), null, 2) + '\n', 'utf8'); } catch { /* fail-open */ }
    return 'Novos recursos disponíveis: ' + fresh.map((r) => r.type + ':' + r.id).join(', ');
  } catch {
    return '';
  }
}

function pm(sub) {
  const r = spawnSync('prismanage ' + sub, { shell: true, encoding: 'utf8', timeout: 20000 });
  return (r.stdout || '') + (r.stderr || '');
}

export const meta = {
  name: 'session-rehydrate',
  events: ['SessionStart'],
  priority: 30,
  outputMode: 'combine',
};

export function matches(input) {
  const source = String(input.source || '');
  return source === 'clear' || source === 'compact';
}

export function execute(input) {
  const source = String(input.source || '');
  const branch = currentBranch();
  const isOrchestrator = branch === 'master' || branch === 'HEAD' || branch === '';

  // Ponteiro 1: estado
  let ctxMsg = '';
  try {
    ctxMsg = JSON.parse(pm('github check context --json')).results[0].message;
  } catch { /* degrade */ }

  // Ponteiro 2: roster
  let roster = '';
  try {
    const l = pm('agent check list').split(/\r?\n/);
    const summary = l.find((x) => x.includes('agente(s) ativo'));
    if (summary) roster = summary.replace(/^[\s✓•⚠]+/, '').trim();
  } catch { /* degrade */ }

  // Ponteiro 3: fila global (só orquestrador)
  let next = '';
  if (isOrchestrator) {
    try {
      const q = pm('github check queue');
      const line = q.split(/\r?\n/).find((x) => x.includes('próximo') || x.includes('proximo'));
      if (line) next = line.trim();
    } catch { /* degrade */ }
  }

  // Ponteiro 4: recursos novos
  const resourceMsg = detectNewResources();

  if (!ctxMsg && !next && !roster && !resourceMsg) return null;

  const role = isOrchestrator ? 'ORQUESTRADOR (master/detached)' : ('AGENTE do thread ' + branch);
  const lines = ['🧭 [prismanage] Re-hidratado apos ' + source + ' — papel: ' + role + ' (estado vem do GitHub):'];
  if (ctxMsg) lines.push('  • Estado: ' + ctxMsg);
  if (roster) lines.push('  • Agentes ativos: ' + roster);
  if (next) lines.push('  • ' + next);
  if (resourceMsg) lines.push('  • ' + resourceMsg);
  if (isOrchestrator) {
    lines.push('  • Orquestrador: NAO implemente aqui. Trabalho isolado em worktree via `prismanage agent sync start <issue>`.');
  } else {
    lines.push('  • Voce e dono deste thread — o proximo passo vem do Estado acima (sync pr/done). NAO pegue a fila global.');
  }

  return hint(lines.join('\n'), 'SessionStart');
}
