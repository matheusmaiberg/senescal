/**
 * github/sync/reconcile.mjs — Varre PRs merged recentemente e reconcilia
 *
 * Comando: senescal github sync reconcile [--days N | --since YYYY-MM-DD] [--limit N]
 *          senescal github sync reconcile --closed-issues [--limit N]
 *
 * Para cada PR merged no período, roda a reconciliação pós-merge (resolve
 * Closes #N, move board, limpa label pipeline:* órfã) e sincroniza a branch de
 * integração. Útil quando o merge veio por workflow/app de auto-merge e o sync
 * done não acompanhou — fecha o ciclo do CASO 5.
 *
 * O modo `--closed-issues` é ortogonal ao scan por --days: cura o board drift
 * FORA da janela de PRs merged, unindo duas fontes (#519) — issue CLOSED com
 * label pipeline:* órfã e item "In Progress" no board cuja issue está CLOSED
 * (drift sem label) — deduplicadas por número (close manual ou PR de merge
 * antigo). Ver `reconcileClosedPipelineIssues` (lib).
 */

import { requireToken } from '../lib/github.mjs';
import { ghCli } from '../lib/sh.mjs';
import { reconcileMergedPR, resolveLinkedIssues, reconcileClosedPipelineIssues } from '../lib/reconcile.mjs';
import { git, gitConfig, isWorktree } from '../../lib/git.mjs';

export default {
  name: 'github-sync-reconcile',
  description: 'Varre PRs merged recentemente e reconcilia (resolve Closes #N, move board, limpa pipeline:* órfã); --closed-issues cura fora da janela',
  when: ['manual'],
  supports_dry_run: true,

  async run(ctx) {
    const { log, paths, args } = ctx;
    const { dryRun } = args;

    const auth = requireToken();
    if (!auth.ok) {
      return { ok: false, message: auth.error, fix_hint: 'Execute: gh auth login' };
    }

    // --closed-issues: cura o board drift FORA da janela de PRs, unindo label
    // pipeline:* órfã (fonte A) + drift de board sem label (fonte B, #519).
    // Modo ORTOGONAL ao scan de PRs merged: roda e retorna, sem tocar no caminho
    // por --days nem na sincronização de branch.
    if (args.flags['closed-issues'] === true) {
      const limit = args.flags.limit ? Number(args.flags.limit) : 200;
      if (!Number.isFinite(limit) || limit <= 0) {
        return { ok: false, message: `--limit inválido: "${args.flags.limit}"`, fix_hint: 'Ex.: senescal github sync reconcile --closed-issues --limit 200' };
      }
      log.info(`Varrendo issues CLOSED com label pipeline:* órfã + itens In Progress no board (limite ${limit})...`);
      const res = await reconcileClosedPipelineIssues({ log, dryRun, limit });
      const scannedClosed = res.scannedClosed ?? res.scanned;
      const boardScanned = res.boardScanned ?? 0;
      // F2: board indisponível ≠ board vazio — nunca afirmar "0 In Progress".
      const boardUnavailable = res.boardUnavailable === true;
      const boardLine = boardUnavailable
        ? 'board: NÃO verificado (falha ao listar)'
        : `${boardScanned} In Progress no board`;
      const scannedLine = `Varridas: ${scannedClosed} closed · ${boardLine}`;
      const boardSuffix = boardUnavailable ? ' — board NÃO verificado (drift de board pode existir)' : '';
      if (res.orphans === 0) {
        return {
          ok: true,
          message: boardUnavailable
            ? 'Nenhuma órfã de label; board não verificado — rode de novo quando o board responder'
            : 'Nenhuma issue CLOSED com pipeline:* órfã nem drift de board (In Progress × CLOSED)',
          details: [scannedLine],
        };
      }
      if (dryRun) {
        return {
          ok: true,
          dry_run: true,
          message: `[dry-run] Curaria ${res.orphans} drift(s) (label pipeline:* órfã e/ou board In Progress × CLOSED)${boardSuffix}`,
          details: [
            scannedLine,
            ...res.items.map((i) => `#${i.number}: ${i.pipelineState && i.pipelineState !== 'board' ? `remover pipeline:${i.pipelineState} + mover board→Done (se no board)` : 'mover board→Done (sem label pipeline:*)'}`),
          ],
        };
      }
      return {
        ok: true,
        message: `${res.cured} label(s) pipeline:* órfã(s) removida(s); ${res.moved} item(ns) movido(s) p/ Done${boardSuffix}`,
        details: [
          `${scannedLine} · drift: ${res.orphans}`,
          ...res.items.map((i) => `#${i.number}: ${i.removed.length ? `−${i.removed.join(',')}` : 'sem label'}${i.boardMoved ? ' · board→Done' : ''}`),
        ],
      };
    }

    const repoRoot = paths.root;
    const integ = ctx.config?.agents?.integrationBranch ?? 'master';

    // Janela de tempo: --days N (default 7) ou --since YYYY-MM-DD.
    const days = args.flags.days ? Number(args.flags.days) : 7;
    if (!Number.isFinite(days) || days <= 0) {
      return { ok: false, message: `--days inválido: "${args.flags.days}" (esperado número > 0)`, fix_hint: 'Ex.: senescal github sync reconcile --days 7' };
    }
    const limit = args.flags.limit ? Number(args.flags.limit) : 30;
    const since = args.flags.since
      ? String(args.flags.since)
      : new Date(Date.now() - days * 86400000).toISOString().slice(0, 10);
    const search = `is:merged merged:>=${since}`;

    // #188: `--closes` força o branch-fallback cego (issue-N sem keyword no
    // corpo); `--no-close` suprime mesmo com keyword no corpo. Default
    // (nenhuma flag): gated pela keyword de fechamento no corpo do PR.
    const forceClose = args.flags.closes === true
      ? true
      : args.flags['no-close'] === true
        ? false
        : undefined;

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
      // Resolve por-PR (read-only: resolveLinkedIssues só faz `gh pr view`) para
      // mostrar exatamente o que o gate por keyword do corpo (#188) decidiria —
      // sem mover board nem fechar nada.
      const perPr = [];
      for (const pr of prs) {
        const nums = await resolveLinkedIssues(pr.number, pr.title, { log, repoRoot, forceClose });
        perPr.push(
          nums.length
            ? `PR #${pr.number}: move #${nums.join(', #')}`
            : `PR #${pr.number}: nada a mover`,
        );
      }
      return {
        ok: true,
        dry_run: true,
        message: `[dry-run] Reconciliaria ${prs.length} PR(s) merged`,
        details: [
          `Busca: ${search}`,
          ...perPr,
          'Ação por PR: resolver Closes #N, mover board, limpar label pipeline:* órfã',
        ],
      };
    }

    let reconciled = 0;
    for (const pr of prs) {
      log.info(`--- PR #${pr.number}: ${pr.title} ---`);
      try {
        await reconcileMergedPR(pr.number, pr.title, { log, repoRoot, forceClose });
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
