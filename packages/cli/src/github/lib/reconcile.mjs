/**
 * github/lib/reconcile.mjs — Reconciliação pós-merge de um PR
 *
 * Resolve as issues vinculadas (Closes/Resolves/Fixes #N) de forma
 * DETERMINÍSTICA, move o PR e as issues para Done no projeto e limpa a label
 * pipeline:* órfã (estado terminal = state CLOSED da própria issue — SFF-012/D-04).
 * Idempotente: pode ser chamado logo após o merge (sync done) OU depois, para
 * um PR já mergeado por workflow/app que o dev não acompanhou (sync reconcile).
 *
 * Extraído de sync/done.mjs (CASO 5) para reuso entre done e reconcile.
 *
 * SFF-010: fuzzy por título removido (D-07). SFF-011: cascata de sub-issues
 * removida (só as referenciadas via Closes #A,#B são fechadas — pelo próprio
 * merge do GitHub). SFF-012: clearPipelineState no caminho de Done.
 */

import {
  findProjectItemForPR,
  ensureProjectItemForIssue,
  moveToStatus,
  clearPipelineState,
} from './github.mjs';
import { ghCli } from './sh.mjs';
import { STATUS_OPTIONS } from './config.mjs';

/**
 * Issues EXPLICITAMENTE vinculadas a um PR — determinístico, zero heurística (SFF-010).
 * (a) closingIssuesReferences (Closes/Fixes/Resolves #N no body/commits);
 * (b) fallback: padrão issue-(\d+) no head ref.
 * Título do PR NUNCA é usado (D-07: fuzzy removido sem flag de compat).
 * Pura — testável sem rede.
 * @param {{ closingRefs?: Array<{ number?: number }>, headRefName?: string|null }} args
 * @returns {number[]} únicos, ordem de descoberta
 */
export function explicitLinkedIssues({ closingRefs, headRefName }) {
  const nums = [];
  for (const ref of closingRefs ?? []) {
    if (ref?.number && !nums.includes(ref.number)) nums.push(ref.number);
  }
  if (nums.length === 0 && headRefName) {
    const m = String(headRefName).match(/issue-(\d+)/i);
    if (m) nums.push(Number(m[1]));
  }
  return nums;
}

/**
 * Resolve os números das issues vinculadas a um PR (fechamento determinístico).
 * Wrapper de rede em torno de `explicitLinkedIssues`: faz o `gh pr view` e repassa
 * os campos brutos. SE vazio → nada a fechar/mover (fechamento determinístico,
 * sem fuzzy por título). Mantém `prTitle` na assinatura por compat de chamada
 * (consumidores em sync/done e sync/reconcile passam), mas NÃO o usa.
 *
 * @param {number} prNumber
 * @param {string} prTitle — NÃO usado (fuzzy removido em SFF-010/D-07); mantido por compat.
 * @param {{ log: object, repoRoot: string }} opts
 * @returns {Promise<number[]>}
 */
export async function resolveLinkedIssues(prNumber, prTitle, { log, repoRoot }) {
  void prTitle; // compat de assinatura; título nunca é usado (SFF-010).
  try {
    const prData = JSON.parse(
      ghCli(['pr', 'view', String(prNumber), '--json', 'closingIssuesReferences,headRefName'], { cwd: repoRoot }),
    );
    const nums = explicitLinkedIssues({
      closingRefs: prData.closingIssuesReferences ?? [],
      headRefName: prData.headRefName,
    });
    if (nums.length === 0) {
      log.info('PR sem issues explicitamente referenciadas — nada a fechar/mover (fechamento determinístico)');
    }
    return nums;
  } catch (err) {
    log.warn(`Erro ao resolver issues vinculadas: ${err.message}`);
    return [];
  }
}

/**
 * Reconcilia um PR merged: move issues/PR para Done e limpa label pipeline:* órfã.
 * NÃO fecha sub-issues em cascata (SFF-011) — só as referenciadas pelo próprio PR
 * (Closes #A,#B) são fechadas, e isso o GitHub faz no merge.
 * @param {number} prNumber
 * @param {string} prTitle — repassado a resolveLinkedIssues (compat); não usado.
 * @param {{ log: object, repoRoot: string }} opts
 * @returns {Promise<{ firstIssueNumber: number|null }>}
 */
export async function reconcileMergedPR(prNumber, prTitle, { log, repoRoot }) {
  log.info(`Resolvendo issue(s) vinculada(s) ao PR #${prNumber}...`);
  const issueNumbers = await resolveLinkedIssues(prNumber, prTitle, { log, repoRoot });

  let firstIssueNumber = null;
  for (const num of issueNumbers) {
    try {
      const item = await ensureProjectItemForIssue(num);
      await moveToStatus(item.itemId, STATUS_OPTIONS.done);
      log.info(`Issue #${num} movida para Done`);
      if (!firstIssueNumber) firstIssueNumber = num;
    } catch (err) {
      log.warn(`Não foi possível mover issue #${num} para Done: ${err.message}`);
    }
    // SFF-012 / D-04: estado terminal = state CLOSED; remove label pipeline:* órfã. Best-effort.
    try {
      const { removed } = clearPipelineState(num);
      if (removed.length) log.info(`Issue #${num}: label ${removed.join(', ')} removida (estado terminal = CLOSED)`);
    } catch (err) {
      log.warn(`Não foi possível limpar pipeline:* da #${num}: ${err.message}`);
    }
  }

  log.info('Movendo PR para "Done" no projeto...');
  try {
    const prItem = findProjectItemForPR(prNumber);
    await moveToStatus(prItem.itemId, STATUS_OPTIONS.done);
  } catch (err) {
    log.warn(`Não foi possível mover PR #${prNumber} para Done: ${err.message}`);
  }

  return { firstIssueNumber };
}
