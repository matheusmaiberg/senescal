/**
 * github/sync/done.mjs — Merge do PR e finalização da task
 *
 * Comando: prismanage github sync done <substring-do-titulo>
 *
 * Fluxo:
 *   1. Encontra PR aberto pelo título (ou pela branch atual como fallback)
 *   2. Valida: PR aberto, mergeable, CI verde, sem CHANGES_REQUESTED
 *   3. Faz merge normal (--merge, delete branch) — squash não é permitido
 *   4. Sincroniza master (fetch + ff-only se seguro)
 *   5. Move issue vinculada para "Done"
 *
 * Política do repo: squash merge não permitido; usar --merge --delete-branch.
 */

import {
  requireToken,
  findPR,
  findIssue,
  findProjectItemForPR,
  ensureProjectItemForIssue,
  moveToStatus,
  execGraphQLSubIssues,
} from '../lib/github.mjs';

import { ghCli, getCurrentBranch, sh } from '../lib/sh.mjs';

import { STATUS_OPTIONS } from '../lib/config.mjs';
import { git, gitConfig } from '../../lib/git.mjs';
import { parsePrNumber } from '../lib/sync-helpers.mjs';

function getPRStatus(prNumber) {
  const raw = ghCli([
    'pr', 'view', String(prNumber),
    '--json', 'number,title,state,mergeStateStatus,mergeable,reviewDecision,statusCheckRollup,headRefName',
  ]);
  return JSON.parse(raw);
}

function validatePR(pr, status) {
  if (status.state !== 'OPEN') {
    return { ok: false, message: `PR #${pr.number} não está aberto (state=${status.state})` };
  }
  if (status.mergeable === 'CONFLICTING') {
    return { ok: false, message: `PR #${pr.number} tem conflitos de merge` };
  }
  if (status.reviewDecision === 'CHANGES_REQUESTED') {
    return { ok: false, message: `PR #${pr.number} tem review com CHANGES REQUESTED` };
  }

  const checks = status.statusCheckRollup ?? [];
  const failed = checks.filter((c) => c.state === 'FAILURE' || c.conclusion === 'FAILURE');
  if (failed.length > 0) {
    const names = failed.map((c) => c.name || c.context || 'check').join(', ');
    return { ok: false, message: `PR #${pr.number} tem checks falhando: ${names}` };
  }

  const pending = checks.filter((c) => c.state === 'PENDING' || c.conclusion === 'PENDING');
  if (pending.length > 0) {
    const names = pending.map((c) => c.name || c.context || 'check').join(', ');
    return { ok: false, message: `PR #${pr.number} aguardando checks: ${names}` };
  }

  return { ok: true };
}

export default {
  name: 'github-sync-done',
  description: 'Merge do PR (--merge, delete branch), sincroniza master e move issue para Done',
  when: ['manual'],
  supports_dry_run: true,

  async run(ctx) {
    const { log, paths, args } = ctx;
    const { dryRun } = args;

    const titleQuery = args.positional[0];
    const repoRoot = paths.root;

    // Branch de integração (sincronizada após o merge); default 'master'.
    const integ = ctx.config?.agents?.integrationBranch ?? 'master';

    const auth = requireToken();
    if (!auth.ok) {
      return { ok: false, message: auth.error, fix_hint: 'Execute: gh auth login' };
    }

    // Encontrar PR
    let pr = null;
    let searchHint = '';
    if (titleQuery) {
      log.info(`Buscando PR: "${titleQuery}"`);
      try {
        pr = findPR(titleQuery);
      } catch (err) {
        searchHint = err.message;
      }
    }

    // Fallback: PR aberto da branch atual
    if (!pr) {
      const branch = getCurrentBranch(repoRoot);
      log.info(`Buscando PR aberto para branch: ${branch}`);
      try {
        const prs = JSON.parse(
          ghCli(['pr', 'list', '--head', branch, '--state', 'open', '--json', 'number,title,headRefName']),
        );
        pr = prs[0] ?? null;
      } catch (err) {
        if (!titleQuery) return { ok: false, message: err.message };
      }
    }

    if (!pr) {
      return {
        ok: false,
        message: titleQuery ? `PR não encontrado: ${searchHint}` : 'Nenhum PR aberto para a branch atual',
        fix_hint: 'Uso: prismanage github sync done <substring-do-titulo>',
      };
    }

    log.info(`Encontrado: PR #${pr.number} — "${pr.title}"`);

    const status = getPRStatus(pr.number);
    const validation = validatePR(pr, status);
    if (!validation.ok) {
      return {
        ok: false,
        message: validation.message,
        fix_hint: 'Resolva reviews/checks antes de mergear',
      };
    }

    if (dryRun) {
      log.warn('Modo --dry-run: nenhuma ação executada');
      return {
        ok: true,
        dry_run: true,
        message: `[dry-run] Mergearia PR #${pr.number} "${pr.title}"`,
        details: [
          `PR #${pr.number}: ${pr.title}`,
          'Ação: gh pr merge --merge --delete-branch',
          `Sincroniza ${integ} (fetch + ff-only se seguro)`,
          'Move issue vinculada para Done',
        ],
      };
    }

    // Antes do merge: se o working dir está NA branch do PR, sair para a branch de
    // integração. `gh pr merge --delete-branch` apaga a branch atual e deixa o
    // working dir em detached HEAD — o que faz o merge (bem-sucedido no GitHub)
    // estourar como erro local não-mapeado e impede o ff do integ.
    const preTreeClean = git(['status', '--porcelain'], { cwd: repoRoot, allowFail: true }).stdout === '';
    if (getCurrentBranch(repoRoot) === status.headRefName && preTreeClean) {
      const co = git(['checkout', integ], { cwd: repoRoot, allowFail: true });
      if (co.ok) log.info(`Working dir movido para ${integ} antes do merge (evita detached HEAD)`);
    }

    // Merge
    log.info('Fazendo merge...');
    try {
      ghCli(['pr', 'merge', String(pr.number), '--merge', '--delete-branch'], { cwd: repoRoot });
      log.info('Merge concluído, branch deletada');
    } catch (err) {
      // gh pode sair não-zero no cleanup LOCAL (ex.: deletar a branch atual) mesmo
      // com o merge já efetivado no GitHub. Confirma o estado real antes de falhar,
      // para não mascarar um merge bem-sucedido como "erro não mapeado".
      const merged = /MERGED/i.test(getPRStatus(pr.number).state);
      if (!merged) throw err;
      log.warn(`gh pr merge reportou erro no cleanup local, mas o PR #${pr.number} está MERGED — seguindo: ${err.message}`);
    }

    // Sincroniza a branch de integração (robusto a detached HEAD)
    const remote = gitConfig(ctx).remote;
    const fetched = git(['fetch', remote, integ], { cwd: repoRoot, allowFail: true });
    if (!fetched.ok) {
      log.warn(`git fetch falhou (offline?) — pulei a sincronizacao do ${integ}`);
    } else {
      let onInteg =
        git(['rev-parse', '--abbrev-ref', 'HEAD'], { cwd: repoRoot, allowFail: true }).stdout === integ;
      const treeClean = git(['status', '--porcelain'], { cwd: repoRoot, allowFail: true }).stdout === '';
      // Se ficou em detached HEAD (ou noutra branch) e a árvore está limpa, volta ao integ.
      if (!onInteg && treeClean) {
        onInteg = git(['checkout', integ], { cwd: repoRoot, allowFail: true }).ok;
      }
      if (onInteg && treeClean) {
        git(['merge', '--ff-only', `${remote}/${integ}`], { cwd: repoRoot, allowFail: true });
        log.info(`${integ} sincronizado (fetch + ff de ${remote}/${integ})`);
      } else {
        log.info(`Fetch de ${remote}/${integ} concluido. Working dir intocado (branch/arvore em uso).`);
      }
    }

    // Mover issue(s) vinculada(s) para Done — resolução determinística
    log.info('Resolvendo issue(s) vinculada(s) ao PR...');
    const issueNumbers = [];
    try {
      // (a) Fonte primária: closingIssuesReferences via gh pr view
      const prData = JSON.parse(
        ghCli(['pr', 'view', String(pr.number), '--json', 'closingIssuesReferences,headRefName'], { cwd: repoRoot }),
      );
      const closingRefs = prData.closingIssuesReferences ?? [];
      for (const ref of closingRefs) {
        if (ref.number) issueNumbers.push(ref.number);
      }

      // (b) Fallback: padrão issue-(\d+) no head ref da branch
      if (issueNumbers.length === 0 && prData.headRefName) {
        const m = prData.headRefName.match(/issue-(\d+)/i);
        if (m) issueNumbers.push(Number(m[1]));
      }

      // (c) Último recurso: fuzzy por título (com warn explícito)
      if (issueNumbers.length === 0) {
        log.warn(
          `Nenhuma issue encontrada via closingIssuesReferences nem pela branch — tentando fuzzy por título "${pr.title}" (último recurso)`,
        );
        try {
          const fuzzy = findIssue(pr.title);
          issueNumbers.push(fuzzy.number);
        } catch (err) {
          log.warn(`Fuzzy por título também falhou: ${err.message}`);
        }
      }
    } catch (err) {
      log.warn(`Erro ao resolver issues vinculadas: ${err.message}`);
    }

    let firstIssueNumber;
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
    const issueNumber = firstIssueNumber;

    // Mover PR para Done no projeto
    log.info('Movendo PR para "Done" no projeto...');
    try {
      const prItem = findProjectItemForPR(pr.number);
      await moveToStatus(prItem.itemId, STATUS_OPTIONS.done);
    } catch (err) {
      log.warn(`Não foi possível mover PR para Done: ${err.message}`);
    }

    // Fechar sub-issues abertas da issue pai
    if (issueNumber) {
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
        const issueNodeId = JSON.parse(ghCli(['issue', 'view', String(issueNumber), '--json', 'id'], { cwd: repoRoot })).id;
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

    return {
      ok: true,
      message: `PR #${pr.number} merged — task finalizada`,
      details: [
        `PR #${pr.number}: merged (--merge, delete-branch)`,
        `Branch: ${status.headRefName}`,
        `Status: Done`,
      ],
    };
  },
};
