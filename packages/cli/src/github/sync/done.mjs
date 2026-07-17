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

import { requireToken, findPR } from '../lib/github.mjs';
import { ghCli, getCurrentBranch } from '../lib/sh.mjs';
import { git, gitConfig, isWorktree } from '../../lib/git.mjs';
import { classifyPRAction } from '../lib/sync-helpers.mjs';
import { reconcileMergedPR } from '../lib/reconcile.mjs';
import { scanDiffForConflictMarkers } from '../lib/conflict-markers.mjs';

function getPRStatus(prNumber) {
  const raw = ghCli([
    'pr', 'view', String(prNumber),
    '--json', 'number,title,state,mergeStateStatus,mergeable,reviewDecision,statusCheckRollup,headRefName',
  ]);
  return JSON.parse(raw);
}

export function validatePR(pr, status) {
  // CASO 4: aceita PR OPEN (vai mergear) ou MERGED (já mergeado por
  // workflow/app — pula o merge e faz só o reconcile pós-merge).
  const action = classifyPRAction(status.state);
  if (!action.ok) {
    return { ok: false, message: `PR #${pr.number}: ${action.message}` };
  }

  // Validações de merge só se aplicam quando vamos mergear (OPEN).
  if (action.action === 'merge') {
    if (status.mergeable === 'CONFLICTING') {
      return { ok: false, message: `PR #${pr.number} tem conflitos de merge` };
    }
    if (status.reviewDecision === 'CHANGES_REQUESTED') {
      return { ok: false, message: `PR #${pr.number} tem review com CHANGES REQUESTED` };
    }

    const checks = status.statusCheckRollup ?? [];

    // Gate específico de docs: se houver um check com nome/contexto contendo
    // "docs", ele deve estar verde. Degrada graciosamente se não houver.
    const docsCheck = checks.find((c) => /docs/i.test(c.name || c.context || ''));
    if (docsCheck) {
      const docsName = docsCheck.name || docsCheck.context || 'docs gate';
      if (docsCheck.state === 'FAILURE' || docsCheck.conclusion === 'FAILURE') {
        return { ok: false, message: `PR #${pr.number}: ${docsName} falhou` };
      }
      if (docsCheck.state === 'PENDING' || docsCheck.conclusion === 'PENDING') {
        return { ok: false, message: `PR #${pr.number}: ${docsName} ainda pendente` };
      }
    }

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
  }

  return { ok: true, action: action.action };
}

/**
 * Camada 2: escaneia o diff do PR por marcadores de conflito NÃO-resolvidos antes
 * do merge. Defesa em profundidade — `mergeable` do GitHub não pega marcadores
 * commitados como texto (regressão #102→#107). Fail-open: se o diff estiver
 * indisponível (offline/timeout), NÃO bloqueia — a Camada 1 (pre-commit) já é o
 * gate duro na origem; aqui só avisamos.
 */
function checkPRConflictMarkers(prNumber) {
  let diff;
  try {
    diff = ghCli(['pr', 'diff', String(prNumber)]);
  } catch (err) {
    return { ok: true, skipped: true, message: `scan de marcadores pulado (diff indisponível): ${String(err.message || err).split('\n')[0]}` };
  }
  const hits = scanDiffForConflictMarkers(diff);
  if (hits.length) {
    const where = hits.slice(0, 5).map((h) => `diff:${h.line}`).join(', ');
    return { ok: false, message: `PR #${prNumber} introduz marcadores de conflito não-resolvidos (${hits.length} ocorr.: ${where})` };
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

    // Encontrar PR — aceita número direto (#N/N), substring (open -> merged) ou branch.
    // CASO 4: PR já mergeado por workflow/app também é processável.
    let pr = null;
    let searchHint = '';
    const numMatch = titleQuery ? String(titleQuery).match(/^#?(\d+)$/) : null;

    if (numMatch) {
      log.info(`Buscando PR por número: #${numMatch[1]}`);
      try {
        const data = JSON.parse(
          ghCli(['pr', 'view', numMatch[1], '--json', 'number,title,headRefName,state']),
        );
        pr = { number: data.number, title: data.title, headRefName: data.headRefName };
      } catch (err) {
        searchHint = err.message;
      }
    } else if (titleQuery) {
      log.info(`Buscando PR aberto: "${titleQuery}"`);
      try {
        pr = findPR(titleQuery);
      } catch (err) {
        searchHint = err.message;
        // Fallback: PR já MERGED (auto-merge por workflow/app).
        log.info(`PR aberto não encontrado; tentando merged...`);
        try {
          const merged = JSON.parse(
            ghCli(['pr', 'list', '--state', 'merged', '--search', titleQuery, '--limit', '5', '--json', 'number,title,headRefName']),
          );
          if (merged.length === 1) pr = merged[0];
          else if (merged.length > 1) searchHint = `Ambíguo: ${merged.length} PRs merged com "${titleQuery}" — use #N`;
        } catch (err2) {
          searchHint = err2.message;
        }
      }
    }

    // Fallback: PR (open ou merged) da branch atual — SÓ quando nenhum seletor
    // explícito foi passado. Um #N/título que falhou ou deu ambíguo NÃO deve
    // silenciosamente cair no PR da branch (agiria no PR errado e engoliria o
    // searchHint "use #N"). numMatch implica titleQuery, então !titleQuery cobre ambos.
    if (!pr && !titleQuery) {
      const branch = getCurrentBranch(repoRoot);
      log.info(`Buscando PR (open/merged) para branch: ${branch}`);
      try {
        const prs = JSON.parse(
          ghCli(['pr', 'list', '--head', branch, '--state', 'all', '--limit', '10', '--json', 'number,title,headRefName']),
        );
        pr = prs[0] ?? null;
      } catch (err) {
        return { ok: false, message: err.message };
      }
    }

    if (!pr) {
      return {
        ok: false,
        message: titleQuery ? `PR não encontrado (open nem merged): ${searchHint}` : 'Nenhum PR para a branch atual',
        fix_hint: 'Uso: prismanage github sync done <substring-ou-#N>  (aceita PR já merged)',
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
    const action = validation.action; // 'merge' | 'reconcile'

    // Camada 2: marcadores de conflito no diff do PR (só ao mergear; reconcile já
    // passou por isso quando mergeou). Fail-open se o diff estiver indisponível.
    if (action === 'merge') {
      const markerCheck = checkPRConflictMarkers(pr.number);
      if (markerCheck.skipped) log.warn(markerCheck.message);
      if (!markerCheck.ok) {
        return { ok: false, message: markerCheck.message, fix_hint: 'Resolva os marcadores de conflito no diff antes de mergear' };
      }
    }

    if (dryRun) {
      log.warn('Modo --dry-run: nenhuma ação executada');
      const isReconcile = action === 'reconcile';
      return {
        ok: true,
        dry_run: true,
        message: isReconcile
          ? `[dry-run] PR #${pr.number} já MERGED — só reconcile`
          : `[dry-run] Mergearia PR #${pr.number} "${pr.title}"`,
        details: [
          `PR #${pr.number}: ${pr.title} (state=${status.state})`,
          isReconcile ? 'Ação: reconcile (merge já feito por workflow/app)' : 'Ação: gh pr merge --merge --delete-branch',
          `Sincroniza ${integ} (fetch + ff-only se seguro)`,
          'Resolve issues vinculadas (Closes #N), move board e limpa label pipeline:* órfã',
        ],
      };
    }

    if (action === 'merge') {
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
        log.info(`gh pr merge reportou erro no cleanup local, mas o PR #${pr.number} está MERGED — seguindo: ${err.message}`);
      }
    } else {
      // CASO 4: PR já MERGED (ex.: auto-merge por workflow/app). Pula o
      // gh pr merge e o checkout pré-merge; só faz sync + reconcile.
      log.info(`PR #${pr.number} já MERGED — pulando merge, indo para reconcile`);
    }

    // Sincroniza a branch de integração localmente APENAS quando explicitamente
    // habilitado ou quando estamos no working dir principal. Em worktrees
    // secundarias o checkout/ff-only pode falhar porque a branch ja esta com
    // checkout em outra worktree; o merge ja foi efetuado no GitHub, entao o
    // sync local e opcional e pode ser feito manualmente depois.
    const syncLocal = ctx.config?.agents?.syncLocalIntegrationBranch ?? !isWorktree(repoRoot);
    if (syncLocal) {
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
    } else {
      log.info(`Sync local de ${integ} desabilitado (worktree secundaria); pulando checkout/ff-only`);
    }

    // Reconciliação pós-merge: resolve Closes #N, move board e limpa label pipeline:* órfã.
    // Extraído em lib/reconcile.mjs (reuso por sync reconcile standalone).
    await reconcileMergedPR(pr.number, pr.title, { log, repoRoot });

    return {
      ok: true,
      message: action === 'reconcile'
        ? `PR #${pr.number} reconciliado (já merged) — task finalizada`
        : `PR #${pr.number} merged — task finalizada`,
      details: [
        `PR #${pr.number}: ${action === 'reconcile' ? 'já merged (reconcile)' : 'merged (--merge, delete-branch)'}`,
        `Branch: ${status.headRefName}`,
        `Status: Done`,
      ],
    };
  },
};
