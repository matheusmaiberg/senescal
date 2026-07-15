/**
 * github/lib/reconcile.mjs — Reconciliação pós-merge de um PR
 *
 * Resolve as issues vinculadas (Closes/Resolves/Fixes #N), move o PR e as
 * issues para Done no projeto e fecha sub-issues abertas da issue pai.
 * Idempotente: pode ser chamado logo após o merge (sync done) OU depois, para
 * um PR já mergeado por workflow/app que o dev não acompanhou (sync reconcile).
 *
 * Extraído de sync/done.mjs (CASO 5) para reuso entre done e reconcile.
 */

import {
  findIssue,
  findProjectItemForPR,
  ensureProjectItemForIssue,
  moveToStatus,
  execGraphQLSubIssues,
} from './github.mjs';
import { ghCli, sh } from './sh.mjs';
import { STATUS_OPTIONS } from './config.mjs';

/**
 * Resolve os números das issues vinculadas a um PR (fechamento determinístico):
 * (a) closingIssuesReferences via gh pr view; (b) padrão issue-(\d+) no head
 * ref; (c) fuzzy por título (último recurso).
 *
 * @param {number} prNumber
 * @param {string} prTitle
 * @param {{ log: object, repoRoot: string }} opts
 * @returns {Promise<number[]>}
 */
export async function resolveLinkedIssues(prNumber, prTitle, { log, repoRoot }) {
  const issueNumbers = [];
  try {
    const prData = JSON.parse(
      ghCli(['pr', 'view', String(prNumber), '--json', 'closingIssuesReferences,headRefName'], { cwd: repoRoot }),
    );
    const closingRefs = prData.closingIssuesReferences ?? [];
    for (const ref of closingRefs) {
      if (ref.number) issueNumbers.push(ref.number);
    }

    if (issueNumbers.length === 0 && prData.headRefName) {
      const m = prData.headRefName.match(/issue-(\d+)/i);
      if (m) issueNumbers.push(Number(m[1]));
    }

    if (issueNumbers.length === 0) {
      log.warn(
        `Nenhuma issue via closingIssuesReferences nem branch — tentando fuzzy por título "${prTitle}" (último recurso)`,
      );
      try {
        issueNumbers.push(findIssue(prTitle).number);
      } catch (err) {
        log.warn(`Fuzzy por título também falhou: ${err.message}`);
      }
    }
  } catch (err) {
    log.warn(`Erro ao resolver issues vinculadas: ${err.message}`);
  }
  return issueNumbers;
}

/**
 * Reconcilia um PR merged: move issues/PR para Done e fecha sub-issues.
 * @param {number} prNumber
 * @param {string} prTitle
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
  }

  log.info('Movendo PR para "Done" no projeto...');
  try {
    const prItem = findProjectItemForPR(prNumber);
    await moveToStatus(prItem.itemId, STATUS_OPTIONS.done);
  } catch (err) {
    log.warn(`Não foi possível mover PR #${prNumber} para Done: ${err.message}`);
  }

  if (firstIssueNumber) {
    log.info('Fechando sub-issues abertas...');
    try {
      const query = `
        query($id: ID!) {
          node(id: $id) {
            ... on Issue {
              subIssues(first: 100) {
                nodes { number state }
              }
            }
          }
        }
      `;
      const issueNodeId = JSON.parse(
        ghCli(['issue', 'view', String(firstIssueNumber), '--json', 'id'], { cwd: repoRoot }),
      ).id;
      const result = execGraphQLSubIssues(query, { id: issueNodeId });
      const subIssues = result?.data?.node?.subIssues?.nodes ?? [];
      for (const sub of subIssues) {
        if (sub.state === 'OPEN') {
          try {
            sh('gh', ['issue', 'edit', String(sub.number), '--state', 'closed'], { cwd: repoRoot });
            log.info(`Sub-issue #${sub.number} fechada`);
          } catch (err) {
            log.warn(`Não foi possível fechar sub-issue #${sub.number}: ${err.message}`);
          }
        }
      }
    } catch (err) {
      log.warn(`Não foi possível listar/fechar sub-issues: ${err.message}`);
    }
  }

  return { firstIssueNumber };
}
