/**
 * github/lib/issue-switch.mjs — Detecção de troca de issue ativa (TG-02, issue #175).
 *
 * `sync start <n>` / `sync state <n>` mudam qual issue está "ativa" numa
 * worktree. Este helper cruza isso com agent/lib/state.mjs (AgentStateStore,
 * #173): se a worktree corrente já tinha uma issue ativa DIFERENTE, devolve
 * um aviso barulhento (P-02 aceito) — NUNCA bloqueia, NUNCA força `/clear`
 * (AX-005, limite do hook: quem decide é o humano/agente). O caller sempre
 * atualiza `active_issue` no state ao final da operação real (nunca em
 * --dry-run).
 *
 * Identidade de "sessão": a worktree corrente (`ctx.paths.root`), não um
 * session_id de hook do Claude Code — mantém multi-provedor zero-Claude
 * (AX-008) e casa com o modelo "1 worktree = 1 agente" já usado no resto do
 * domínio agent (`git worktree list` é a ground truth; mesmo raciocínio de
 * agent/lib/resolver.mjs, que casa metadados por `worktree_path`).
 *
 * ISP: só compõe agent/lib/state.mjs (consome, não altera) — nenhuma lógica
 * de git/board mora aqui.
 */

import path from 'node:path';
import { getAgentState, upsertAgentState } from '../../agent/lib/state.mjs';

// Mesmo racional de normalização de path do resolver.mjs: no Windows, a
// mesma worktree pode aparecer com capitalização de drive/separador
// diferentes entre chamadas — normaliza para a comparação/gravação bater.
const CASE_INSENSITIVE_PATHS = process.platform === 'win32';

function sessionKey(ctx) {
  const resolved = path.resolve(ctx.paths.root);
  return CASE_INSENSITIVE_PATHS ? resolved.toLowerCase() : resolved;
}

/**
 * Canonicaliza número de issue em `#<int>` — aceita `175`, `'175'`, `'#175'`.
 * Mesma regra de agent/lib/checkpoint.mjs: nunca deixa um `#` dobrar (ex.:
 * `#${'#175'}` viraria `##175`) nem lixo virar chave de comparação. Lança em
 * inválido (fail-loud consistente com o restante do domínio agent).
 */
function canonicalIssue(issueNumber) {
  const n = Number(String(issueNumber ?? '').replace(/^#/, '').trim());
  if (!Number.isInteger(n) || n <= 0) {
    throw new Error(`issue-switch: número de issue inválido: "${issueNumber}". Use um inteiro positivo (ex.: 175).`);
  }
  return `#${n}`;
}

/**
 * Compara a issue alvo com o `active_issue` já registrado para esta
 * worktree. Leitura PURA (sem efeito colateral) — chame antes de
 * `recordActiveIssue`.
 *
 * @param {object} ctx
 * @param {number|string} issueNumber
 * @returns {string|null} mensagem de aviso, ou `null` se não há troca (mesma
 *   issue, ou nenhuma issue ativa registrada ainda — first run silencioso)
 */
export function detectIssueSwitch(ctx, issueNumber) {
  const next = canonicalIssue(issueNumber);
  const previous = getAgentState(ctx, sessionKey(ctx))?.active_issue ?? null;
  if (!previous || previous === next) return null;
  const previousNumber = previous.replace(/^#+/, '');
  return `⚠ trocando ${previous} → ${next}: contexto de ${previous} pode poluir — salve checkpoint (\`agent sync checkpoint ${previousNumber}\`) e considere /clear + reidratação`;
}

/**
 * Atualiza `active_issue` no state para a worktree corrente. Chame só na
 * execução REAL (nunca em --dry-run — o AgentStateStore é a "mesa comum"
 * entre worktrees, um dry-run não pode gravar nela).
 *
 * @param {object} ctx
 * @param {number|string} issueNumber
 */
export function recordActiveIssue(ctx, issueNumber) {
  upsertAgentState(ctx, { session_id: sessionKey(ctx), active_issue: canonicalIssue(issueNumber) });
}
