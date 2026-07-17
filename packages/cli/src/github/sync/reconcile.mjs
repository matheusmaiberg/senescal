/**
 * github/sync/reconcile.mjs — Varre PRs merged recentemente e reconcilia
 *
 * Comando: prismanage github sync reconcile [--days N | --since YYYY-MM-DD] [--limit N]
 *
 * Para cada PR merged no período, roda a reconciliação pós-merge (resolve
 * Closes #N, move board, limpa label pipeline:* órfã) e sincroniza a branch de
 * integração. Útil quando o merge veio por workflow/app de auto-merge e o sync
 * done não acompanhou — fecha o ciclo do CASO 5.
 */

import { requireToken } from '../lib/github.mjs';
import { ghCli } from '../lib/sh.mjs';
import { reconcileMergedPR } from '../lib/reconcile.mjs';
import { git, gitConfig, isWorktree } from '../../lib/git.mjs';

export default {
  name: 'github-sync-reconcile',
  description: 'Varre PRs merged recentemente e reconcilia (resolve Closes #N, move board, limpa pipeline:* órfã)',
  when: ['manual'],
  supports_dry_run: true,

  async run(ctx) {
    const { log, paths, args } = ctx;
    const { dryRun } = args;

    const auth = requireToken();
    if (!auth.ok) {
      return { ok: false, message: auth.error, fix_hint: 'Execute: gh auth login' };
    }

    const repoRoot = paths.root;
    const integ = ctx.config?.agents?.integrationBranch ?? 'master';

    // Janela de tempo: --days N (default 7) ou --since YYYY-MM-DD.
    const days = args.flags.days ? Number(args.flags.days) : 7;
    if (!Number.isFinite(days) || days <= 0) {
      return { ok: false, message: `--days inválido: "${args.flags.days}" (esperado número > 0)`, fix_hint: 'Ex.: prismanage github sync reconcile --days 7' };
    }
    const limit = args.flags.limit ? Number(args.flags.limit) : 30;
    const since = args.flags.since
      ? String(args.flags.since)
      : new Date(Date.now() - days * 86400000).toISOString().slice(0, 10);
    const search = `is:merged merged:>=${since}`;

    log.info(`Buscando PRs merged (${search}, limite ${limit})...`);
    let prs = [];
    try {
      prs = JSON.parse(
        ghCli(['pr', 'list', '--state', 'merged', '--search', search, '--limit', String(limit), '--json', 'number,title,headRefName']),
      );
    } catch (err) {
      return { ok: false, message: `Falha ao listar PRs merged: ${err.message}`, fix_hint: 'Confira gh auth e acesso ao repo' };
    }

    if (prs.length === 0) {
      return { ok: true, message: 'Nenhum PR merged no período', details: [`Busca: ${search}`] };
    }

    log.info(`${prs.length} PR(s) merged no período`);

    if (dryRun) {
      log.warn('Modo --dry-run: nenhuma ação executada');
      return {
        ok: true,
        dry_run: true,
        message: `[dry-run] Reconciliaria ${prs.length} PR(s) merged`,
        details: [
          `Busca: ${search}`,
          ...prs.map((p) => `PR #${p.number}: ${p.title}`),
          'Ação por PR: resolver Closes #N, mover board, limpar label pipeline:* órfã',
        ],
      };
    }

    let reconciled = 0;
    for (const pr of prs) {
      log.info(`--- PR #${pr.number}: ${pr.title} ---`);
      try {
        await reconcileMergedPR(pr.number, pr.title, { log, repoRoot });
        reconciled++;
      } catch (err) {
        log.warn(`Falha ao reconciliar PR #${pr.number}: ${err.message}`);
      }
    }

    // Sincroniza a branch de integração localmente APENAS quando explicitamente
    // habilitado ou quando estamos no working dir principal. Em worktrees
    // secundarias o checkout/ff-only pode falhar porque a branch ja esta com
    // checkout em outra worktree.
    let syncStatus = 'desabilitado (worktree secundaria)';
    const syncLocal = ctx.config?.agents?.syncLocalIntegrationBranch ?? !isWorktree(repoRoot);
    if (syncLocal) {
      const remote = gitConfig(ctx).remote;
      const fetched = git(['fetch', remote, integ], { cwd: repoRoot, allowFail: true });
      if (fetched.ok) {
        syncStatus = 'sincronizado';
        const onInteg = git(['rev-parse', '--abbrev-ref', 'HEAD'], { cwd: repoRoot, allowFail: true }).stdout === integ;
        const treeClean = git(['status', '--porcelain'], { cwd: repoRoot, allowFail: true }).stdout === '';
        if (onInteg && treeClean) {
          git(['merge', '--ff-only', `${remote}/${integ}`], { cwd: repoRoot, allowFail: true });
          log.info(`${integ} sincronizado`);
        } else {
          log.info(`Fetch de ${remote}/${integ} concluído. Working dir intocado (branch/árvore em uso).`);
        }
      } else {
        syncStatus = 'fetch falhou';
        log.warn(`git fetch falhou (offline?) — pulei a sincronização do ${integ}`);
      }
    } else {
      log.info(`Sync local de ${integ} desabilitado (worktree secundaria); pulando checkout/ff-only`);
    }

    return {
      ok: true,
      message: `${reconciled}/${prs.length} PR(s) reconciliados`,
      details: [
        `Período: ${search}`,
        `Reconciliados: ${reconciled}/${prs.length}`,
        `${integ}: ${syncStatus}`,
      ],
    };
  },
};
