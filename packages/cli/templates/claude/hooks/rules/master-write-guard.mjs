/**
 * rules/master-write-guard.mjs — Gate: isolamento de worktree POR PADRÃO.
 * Bloqueia escrita de arquivo no working dir PRINCIPAL, sempre — não só em
 * branch protegida/detached.
 *
 * BLOQUEIA Write / Edit / MultiEdit / NotebookEdit cujo arquivo-alvo fique
 * dentro da worktree PRINCIPAL, qualquer que seja a branch ali (master/main,
 * detached, ou qualquer outra — um checkout de branch existente sem '-b' no
 * dir principal não passa por protected-branch, que só olha verbos git de
 * "início de trabalho"; sem este gate cobrindo TODA branch, a escrita de
 * arquivo nesse estado ficava livre). Isolamento deixa de ser algo que o
 * agente precisa lembrar de fazer — é o comportamento padrão inescapável.
 *
 * Os gates existentes só bloqueiam VERBOS git (protected-branch barra
 * commit/checkout -b; dirty-tree barra sync em árvore suja). Esta regra
 * intercepta a ESCRITA DE ARQUIVO em si — onde o trabalho começa — evitando
 * o ruído (ex.: '?? docs/melhorias/') que um 'git add -A' acidental engole
 * para dentro de um PR.
 *
 * Fail-open absoluto: erro/ausência de git → permite. Somente leitura de
 * estado git ('git worktree list --porcelain'); nunca escreve nada.
 * Sem rede, sem spawn do CLI prismanage (rule git-only, hot path).
 *
 * ──────────────────────────────────────────────────────────────────────────
 * PARA AGENTES — COMO SE PORTAR
 *
 * ✅ PERMITIDOS:
 *   - Write/Edit em path de worktree isolada (o agente é dono da árvore)
 *   - Write/Edit em path fora de qualquer worktree do repo (scratchpad, tmp)
 *   - Write/Edit em '.prismanage/**' do dir principal (estado de orquestração)
 *
 * ❌ BLOQUEADOS:
 *   - Write/Edit/MultiEdit/NotebookEdit em path do dir PRINCIPAL, SEMPRE —
 *     master/main, detached, OU qualquer outra branch (inclui EDIT de
 *     arquivo já existente, não só criação)
 *
 * 💡 SE RECEBEU DENY:
 *   Trabalhe isolado: 'prismanage github sync start <issue>' (ou
 *   'prismanage agent sync start <nome>') cria worktree própria. Artefatos
 *   de orquestração em .prismanage/ continuam permitidos no dir principal.
 *
 * Ver: .claude/hooks/HOOKS-CHEATSHEET.md
 * ──────────────────────────────────────────────────────────────────────────
 */

import path from 'node:path';
import { listWorktrees } from '../conditions/git-state.mjs';
import { deny } from '../actions/deny.mjs';

export const meta = {
  name: 'master-write-guard',
  events: ['PreToolUse'],
  priority: 85,
};

/** Ferramentas de escrita e o campo de tool_input que carrega o caminho. */
const FILE_TOOL_FIELDS = {
  Write: 'file_path',
  Edit: 'file_path',
  MultiEdit: 'file_path',
  NotebookEdit: 'notebook_path',
};

const DEFAULT_BRANCHES = ['master', 'main'];
const DEFAULT_EXEMPT_PREFIXES = ['.prismanage/'];

/**
 * Extrai o caminho-alvo do tool_input (ou '' se não é ferramenta de escrita).
 * @param {object} input — payload PreToolUse
 * @returns {string}
 */
export function extractTargetPath(input) {
  const field = FILE_TOOL_FIELDS[String(input?.tool_name || '')];
  if (!field) return '';
  return String(input?.tool_input?.[field] || '').trim();
}

export function matches(input) {
  return extractTargetPath(input) !== '';
}

/** Normalização de path-chave: slashes + lowercase (case-insensitive Windows). */
function normPath(p) {
  return String(p || '').replace(/\\/g, '/').toLowerCase();
}

/**
 * Caminho relativo isento por prefixo (estado de orquestração)?
 * Comparação por segmento: '.prismanage/' isenta '.prismanage/x' mas
 * NÃO isenta '.prismanageiro/x'.
 * @param {string} relPath — relativo à raiz da worktree, slashes
 * @param {string[]} [prefixes]
 * @returns {boolean}
 */
export function isExempted(relPath, prefixes = DEFAULT_EXEMPT_PREFIXES) {
  const rel = normPath(relPath).replace(/^\.\//, '');
  return (prefixes || []).some((p) => {
    const pref = normPath(p).replace(/\/+$/, '');
    return pref !== '' && (rel === pref || rel.startsWith(pref + '/'));
  });
}

/**
 * Worktree que contém o caminho (PREFIXO MAIS LONGO vence — worktrees/ fica
 * dentro do dir principal). Fail-open: nenhum contém → null.
 * @param {Array<{path: string, branch: string|null, isMain: boolean}>} entries
 * @param {string} filePath
 * @returns {{ entry: object, relPath: string }|null} relPath com slashes, sem './'
 */
export function findContainingWorktree(entries, filePath) {
  const target = normPath(path.resolve(String(filePath || '')));
  let best = null;
  let bestRoot = '';
  for (const entry of entries || []) {
    const root = normPath(path.resolve(String(entry.path || '')));
    if (!root) continue;
    const rootSlash = root.endsWith('/') ? root : root + '/';
    if (target === root || target.startsWith(rootSlash)) {
      if (!best || root.length > bestRoot.length) {
        best = entry;
        bestRoot = root;
      }
    }
  }
  if (!best) return null;
  const rel = target.slice(bestRoot.length).replace(/^\/+/, '');
  return { entry: best, relPath: rel };
}

export function execute(input, { rule } = {}) {
  const filePath = extractTargetPath(input);
  if (!filePath) return null;

  const entries = listWorktrees();
  if (entries.length === 0) return null; // fail-open: git ausente / fora de repo

  const hit = findContainingWorktree(entries, filePath);
  if (!hit) return null; // fora de qualquer worktree do repo

  // Worktree isolada (não-principal): o agente é dono da árvore → permite.
  if (!hit.entry.isMain) return null;

  const branches = Array.isArray(rule?.branches) && rule.branches.length > 0
    ? rule.branches : DEFAULT_BRANCHES;
  const exempt = Array.isArray(rule?.exemptPrefixes)
    ? rule.exemptPrefixes : DEFAULT_EXEMPT_PREFIXES;
  if (isExempted(hit.relPath, exempt)) return null;

  // Isolamento por padrão: dir PRINCIPAL bloqueia SEMPRE, qualquer branch —
  // não só master/main/detached (fecha o gap de um checkout pra branch
  // existente, sem '-b', que protected-branch não intercepta).
  const branch = hit.entry.branch; // null = detached
  const motivo = branch === null
    ? 'está detached (modelo master-fixo: o dir principal é só ref-alvo de integração)'
    : branches.includes(branch)
      ? `está na branch protegida '${branch}'`
      : `está na branch '${branch}' — isolamento por padrão: o dir PRINCIPAL nunca é lugar de trabalho, mesmo fora de master/main`;
  return deny(
    `prismanage: o arquivo '${filePath}' fica no working dir PRINCIPAL, que ${motivo} — ` +
    `criar/editar arquivos aí é bloqueado (master-write-guard). ` +
    `Trabalhe isolado: 'prismanage github sync start <issue>' (ou 'prismanage agent sync start <nome>') ` +
    `cria worktree própria. Artefatos de orquestração em .prismanage/ continuam permitidos.`
  );
}
