/**
 * rules/issue-state-check.mjs — Verifica estado da issue antes de comandos prismanage.
 *
 * PROBLEMA: 2 incidentes documentados (MEMORY.md: "Re-cheque estado da issue antes
 * de delegar") de delegar implementação/PR para issue já CLOSED. O pipeline label
 * (stale) não reflete o estado real — sync state mostra "implementing" mas a issue
 * foi fechada por outra sessão/PR.
 *
 * SOLUÇÃO: intercepta `prismanage github sync start <N>` e `sync state <N> <estado>`,
 * extrai o número da issue, consulta `gh issue view <N> --json state,closedAt`. Se
 * state !== 'OPEN', bloqueia com deny específico.
 *
 * FAIL-OPEN: se gh falhar (network, auth, issue inexistente), permite.
 * CACHE: TTL 30s (in-memory, por processo) para evitar spawn duplicado.
 *
 * LIMITAÇÃO CONHECIDA (review c1, W1):
 * - `sync pr <substring>` NÃO é coberto — substring de título exige lookup por
 *   substring antes do check de state (complexidade alta). O caso de uso mais comum
 *   (roteção no PR) fica sem proteção. Futuro: implementar lookup via
 *   `prismanage github check pr-issues` ou `gh issue list --search`.
 * - `sync done` — não tem número, e o comando já falha naturalmente se a issue não existe.
 *
 * ═══════════════════════════════════════════════════════════════════════════
 * PARA AGENTES — COMO SE PORTAR:
 * ═══════════════════════════════════════════════════════════════════════════
 *
 * ⚠️ Este hook bloqueia APENAS 2 comandos `prismanage` (se a issue estiver CLOSED):
 *    - prismanage github sync start <N>
 *    - prismanage github sync state <N> <estado>
 *
 * ✅ Todos os OUTROS comandos `prismanage` passam livremente por este hook:
 *    - prismanage github sync push / sync pr / sync done
 *    - prismanage github check context / queue / playbook / etc.
 *    - prismanage github make issue
 *    - prismanage agent sync start / finish / merge
 *    - prismanage list
 *    - E todos os outros comandos prismanage
 *
 * 💡 Se você recebeu deny deste hook:
 *    - A issue #N está CLOSED — NÃO trabalhe nela
 *    - Verifique o estado: `gh issue view <N> --json state,title,closedAt`
 *    - Se a issue foi fechada por engano, reabra no GitHub
 *    - Se você quer trabalhar numa issue diferente, use o número correto
 *
 * ✅ Fail-open: se `gh` falhar (rede/auth/timeout), permite o comando.
 *
 * Ver cheatsheet completo: .claude/hooks/HOOKS-CHEATSHEET.md
 * ═══════════════════════════════════════════════════════════════════════════
 */

import { spawnSync } from 'node:child_process';
import { parseCommand, prismanageTokens } from '../lib/command-verbs.mjs';
import { deny } from '../actions/deny.mjs';

export const meta = {
  name: 'issue-state-check',
  events: ['PreToolUse'],
  priority: 160, // acima de prismanage-lock (100)
};

// Cache TTL 30s (in-memory, por processo)
const cache = new Map();
const CACHE_TTL_MS = 30_000;

/**
 * Extrai o número da issue de comandos prismanage github sync start/state.
 * Retorna null se não for um desses comandos ou se não tiver número.
 *
 * Detecta:
 * - prismanage github sync start <N>
 * - prismanage github sync state <N> <estado>
 *
 * @param {string} cmd
 * @returns {string|null} — número da issue (sem '#'), ou null
 */
export function extractIssueNumber(cmd) {
  for (const seg of parseCommand(cmd)) {
    const tokens = prismanageTokens(seg);
    if (!tokens || tokens.length < 4) continue;

    // tokens = ['github', 'sync', 'start', '<N>', ...]
    // tokens = ['github', 'sync', 'state', '<N>', '<estado>', ...]
    if (tokens[0] !== 'github') continue;
    if (tokens[1] !== 'sync') continue;

    const action = tokens[2];
    if (action !== 'start' && action !== 'state') continue;

    const issueRef = tokens[3];
    // issueRef pode ser: '<N>' ou '#<N>'
    const match = /^#?(\d+)$/.exec(issueRef);
    if (match) return match[1];
  }

  return null;
}

/**
 * Consulta o estado da issue via gh CLI.
 * Retorna { state: 'OPEN'|'CLOSED', closedAt: string|null } ou null se falhar.
 * Usa cache TTL 30s para evitar spawn duplicado.
 *
 * @param {string} issueNumber — número da issue (sem '#')
 * @returns {{ state: string, closedAt: string|null }|null}
 */
export function checkIssueState(issueNumber) {
  const now = Date.now();
  const cached = cache.get(issueNumber);
  if (cached && now - cached.timestamp < CACHE_TTL_MS) {
    return cached.data;
  }

  // spawnSync: gh issue view <N> --json state,closedAt
  const result = spawnSync(
    'gh',
    ['issue', 'view', issueNumber, '--json', 'state,closedAt'],
    {
      encoding: 'utf8',
      timeout: 5000, // 5s timeout
      stdio: ['ignore', 'pipe', 'ignore'], // ignora stderr
    }
  );

  if (result.status !== 0 || result.error) {
    // Fail-open: se gh falhar (network, auth, etc.), permite
    return null;
  }

  try {
    const data = JSON.parse(result.stdout);
    const parsed = {
      state: data.state, // 'OPEN' | 'CLOSED'
      closedAt: data.closedAt || null,
    };

    // Atualiza cache
    cache.set(issueNumber, { data: parsed, timestamp: now });

    return parsed;
  } catch {
    // JSON parse error → fail-open
    return null;
  }
}

export function matches(input) {
  if (input.tool_name !== 'Bash') return false;
  const cmd = String(input.tool_input?.command || '');
  return extractIssueNumber(cmd) !== null;
}

export function execute(input) {
  const cmd = String(input.tool_input?.command || '');
  const issueNumber = extractIssueNumber(cmd);

  if (!issueNumber) return null; // fail-open

  const state = checkIssueState(issueNumber);

  if (!state) return null; // fail-open (gh falhou ou cache miss)

  if (state.state !== 'OPEN') {
    const closedAt = state.closedAt ? ` (fechada em ${state.closedAt})` : '';
    const reason = `prismanage: issue #${issueNumber} está ${state.state}${closedAt}. Pipeline label pode estar stale.\nConfirme antes de prosseguir: gh issue view ${issueNumber} --json state,title,closedAt`;
    return deny(reason);
  }

  return null; // OPEN → permite
}

// Exportado para teste: limpa o cache
export function _clearCacheForTest() {
  cache.clear();
}
