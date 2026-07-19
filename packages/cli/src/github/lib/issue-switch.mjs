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
 * Nota (review c1, I1 — aceito e documentado): em `sync start` modo
 * 'worktree', o registro acontece para o dir onde o COMANDO rodou (o hub),
 * não para a worktree provisionada — coerente com "sessão = worktree do
 * comando". Um hub orquestrando N issues verá o aviso a cada delegação; é
 * ruído esperado, não bug (o aviso nunca bloqueia).
 *
 * ISP: só compõe agent/lib/state.mjs (consome, não altera) — nenhuma lógica
 * de git/board mora aqui. DRY (review c1, E2): issue-ref e normalização de
 * path vêm das fontes únicas #lib/issue-ref e agent/lib/paths.mjs.
 */

import path from 'node:path';
import { getAgentState, upsertAgentState } from '../../agent/lib/state.mjs';
import { normPath } from '../../agent/lib/paths.mjs';
import { canonicalIssueRef } from '#lib/issue-ref';

function sessionKey(ctx) {
  return normPath(ctx.paths.root);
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
  const next = canonicalIssueRef(issueNumber, 'issue-switch');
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
 * Grava também `worktree_path` (review c1, W2): o resolver casa metadados
 * EXCLUSIVAMENTE por worktree_path, então sem ele o active_issue registrado
 * seria invisível para `agent check list`/resolveAssignments.
 *
 * @param {object} ctx
 * @param {number|string} issueNumber
 */
export function recordActiveIssue(ctx, issueNumber) {
  upsertAgentState(ctx, {
    session_id: sessionKey(ctx),
    worktree_path: path.resolve(ctx.paths.root),
    active_issue: canonicalIssueRef(issueNumber, 'issue-switch'),
  });
}
