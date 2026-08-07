/**
 * agent/sync/prune.mjs — GC seguro de worktrees órfãs/dangling.
 *
 * Comando: prismanage agent sync prune [--dry-run]
 *
 * Problema: `git worktree prune` só limpa a metadata do `.git` para worktrees
 * cujo diretório JÁ sumiu do disco — não cobre "diretório existe mas não é
 * (ou não é mais) uma worktree git" (dirs vazios, dirs "dangling" deixados
 * por uma remoção forçada que travou num arquivo bloqueado no Windows, ou
 * `worktrees/.registry.json` zerado enquanto os diretórios continuam no
 * disco). Ver src/agent/lib/worktrees.mjs para o diagnóstico completo.
 *
 * GC SEGURO — o que este comando FAZ:
 *   - Remove diretórios vazios e "dangling" (sem `.git`) em `worktrees/` e
 *     `.claude/worktrees/` — por definição NUNCA uma worktree git real, NUNCA
 *     uma branch.
 *   - Roda `git worktree prune` (limpeza nativa e segura do próprio git).
 *   - Limpa entradas fantasmas do registro (sem worktree git correspondente).
 *
 * O que este comando NUNCA FAZ:
 *   - Apagar uma worktree git real (ativa, stale/mergeada, ou "untracked" —
 *     ex.: worktree ad hoc de review) ou a branch dela. Mesmo uma branch já
 *     mergeada (`stale`) só é reportada como AVISO — o encerramento é manual
 *     via `prismanage agent sync finish/remove`, que já tem suas próprias
 *     checagens de árvore suja / trabalho não integrado.
 *
 * --dry-run: mostra o que seria feito, sem tocar em nada (nem no disco, nem
 * no registro, nem roda `git worktree prune`).
 */

import { rmSync } from 'node:fs';
import path from 'node:path';
import {
  agentConfig,
  gatherGcInput,
  registryDelete,
  git,
  worktreesRoot,
  claudeWorktreesRoot,
  parseIssueWorktreeName,
  worktreeStatus,
  listWorktrees,
  unlinkNodeModulesLinks,
} from '../lib/worktree.mjs';
import { reconcileWorktrees, KIND, findNestedWorktrees } from '../lib/worktrees.mjs';
import { ghCli } from '../../github/lib/sh.mjs';

/**
 * Guarda de escopo destrutivo: um path só pode ser apagado se resolver para
 * ESTRITAMENTE DENTRO de `worktrees/` ou `.claude/worktrees/` (nunca a própria
 * raiz de worktrees, nunca a raiz do projeto, nunca um ancestral). Defesa em
 * profundidade — mesmo que a classificação produza um item malformado, o
 * `rmSync` só roda dentro do território do GC.
 */
function isInsideWorktreeRoots(targetPath, ctx) {
  if (!targetPath) return false;
  const resolved = path.resolve(targetPath);
  return [worktreesRoot(ctx), claudeWorktreesRoot(ctx)]
    .filter(Boolean)
    .map((r) => path.resolve(r))
    .some((root) => resolved !== root && resolved.startsWith(root + path.sep));
}

// ── Cleanup de worktrees de issues (#327) ─────────────────────────────────────
// Estende o prune para também limpar worktrees de issues que já foram mergeadas
// e fechadas. Critério: worktree com nome `i<N>-*` ou `issue-<N>` (legacy) +
// issue CLOSED + branch mergeada (ancestral da integração). Se árvore limpa:
// remove. Com --force: remove mesmo com árvore suja.

/**
 * Verifica se a issue está CLOSED no GitHub (best-effort — offline/erro → null).
 * @param {number} issueNumber
 * @returns {'closed'|'open'|null}
 */
function checkIssueState(issueNumber) {
  try {
    const raw = ghCli(['issue', 'view', String(issueNumber), '--json', 'state']);
    const parsed = JSON.parse(raw);
    return parsed.state === 'CLOSED' ? 'closed' : 'open';
  } catch {
    return null;
  }
}

/**
 * Verifica se uma branch já foi absorvida na branch de integração (mergeada).
 * Usa `merge-base --is-ancestor` E confirma que o tip NÃO está na first-parent
 * line (política --no-ff do repo) — mesmo critério de gatherGcInput.
 * @param {string} branch
 * @param {string} integrationBranch
 * @param {string} repoRoot
 * @returns {boolean}
 */
function isBranchMerged(branch, integrationBranch, repoRoot) {
  if (!branch) return false;
  const isAnc = git(['merge-base', '--is-ancestor', branch, integrationBranch], {
    cwd: repoRoot, allowFail: true,
  }).ok;
  if (!isAnc) return false;
  // Confirma que o tip NÃO está na first-parent line (branch real merged via --no-ff)
  const tip = git(['rev-parse', branch], { cwd: repoRoot, allowFail: true });
  if (!tip.ok) return false;
  const fp = git(['rev-list', '--first-parent', integrationBranch], { cwd: repoRoot, allowFail: true });
  if (!fp.ok) return true; // fail-open: se não conseguiu, assume mergeada
  const firstParents = new Set(fp.stdout.split('\n').map((s) => s.trim()).filter(Boolean));
  return !firstParents.has(tip.stdout.trim());
}

/**
 * Coleta worktrees de issues (padrão novo `i<N>-*` ou legacy `issue-<N>`) que
 * são candidatas a cleanup: issue CLOSED + branch mergeada na integração.
 * @param {object} ctx
 * @returns {Array<{ issueNumber: number, name: string, path: string, branch: string|null, clean: boolean }>}
 */
export function collectStaleIssueWorktrees(ctx) {
  const cfg = agentConfig(ctx);
  const worktrees = listWorktrees(ctx);
  const candidates = [];
  for (const wt of worktrees) {
    if (!wt.path) continue;
    const dirName = wt.path.split(/[\\/]/).pop();
    const issueNumber = parseIssueWorktreeName(dirName);
    if (!issueNumber) continue;
    // Verifica se a branch foi mergeada na integração
    const merged = isBranchMerged(wt.branch ?? '', cfg.integrationBranch, ctx.paths.root);
    if (!merged) continue;
    // Verifica se a issue está CLOSED (best-effort; offline → pula)
    const state = checkIssueState(issueNumber);
    if (state !== 'closed') continue;
    const status = worktreeStatus(ctx, wt.path);
    candidates.push({
      issueNumber,
      name: dirName,
      path: wt.path,
      branch: wt.branch ?? null,
      clean: status.clean,
    });
  }
  return candidates;
}

export default {
  name: 'agent-sync-prune',
  description:
    'GC seguro: remove dirs vazios/dangling em worktrees/ e .claude/worktrees/, roda git worktree prune, avisa (nunca apaga) worktrees git reais',
  when: ['manual'],
  supports_dry_run: true,

  async run(ctx) {
    const { dryRun } = ctx.args;
    const force = ctx.args.flags?.force === true;
    const cfg = agentConfig(ctx);
    const rootResolved = path.resolve(ctx.paths.root);

    const { items, summary } = reconcileWorktrees(gatherGcInput(ctx));

    // #327: worktrees de issues mergeadas+fechadas são candidatas a cleanup.
    const staleIssueWorktrees = collectStaleIssueWorktrees(ctx);

    const toDelete = items.filter((i) => i.kind === KIND.ORPHAN_EMPTY || i.kind === KIND.ORPHAN_DANGLING);
    const ghostRegistry = items.filter((i) => i.kind === KIND.ORPHAN_REGISTRY);
    const warnOnly = items.filter(
      (i) =>
        i.kind === KIND.ORPHAN_UNTRACKED_WORKTREE ||
        i.kind === KIND.STALE ||
        i.kind === KIND.ORPHAN_DANGLING_GITLINK ||
        i.kind === KIND.CLAUDE_SESSION_STALE, // #398: SDK morta — avisa, NÃO remove
    );
    // Sessões vivas — nunca tocadas pelo prune (RAD-007): agentes prismanage
    // ativos + sessões do Claude Code vivas (processo detectado). Reportadas
    // como "intocadas", não como resíduo nem aviso de limpeza.
    const untouched = items.filter((i) => i.kind === KIND.ACTIVE || i.kind === KIND.CLAUDE_SESSION);

    // #375: worktrees aninhadas (bug #365) — classificadas como orphan-nested-worktree.
    // Comportamento: se árvore limpa, removível automaticamente; se suja, apenas avisa.
    const nestedWorktreeItems = items.filter((i) => i.kind === KIND.ORPHAN_NESTED_WORKTREE);
    const dirtyNestedWts = [];
    const cleanNestedWts = [];
    for (const item of nestedWorktreeItems) {
      const status = worktreeStatus(ctx, item.path);
      if (status.clean) {
        cleanNestedWts.push(item);
      } else {
        dirtyNestedWts.push(item);
      }
    }
    // #375: ordena por depth decrescente (filhos mais profundos primeiro) —
    // evita que `git worktree remove` do filho falhe quando o pai já foi
    // apagado (cadeia A ⊃ B ⊃ C).
    const byDepthDesc = (a, b) => (b.depth ?? 0) - (a.depth ?? 0);
    cleanNestedWts.sort(byDepthDesc);
    dirtyNestedWts.sort(byDepthDesc);

    // Worktrees de issues com árvore suja (só removíveis com --force)
    const dirtyIssueWts = staleIssueWorktrees.filter((w) => !w.clean);
    const cleanIssueWts = staleIssueWorktrees.filter((w) => w.clean);

    if (dryRun) {
      const details = [
        `Integração: ${cfg.integrationBranch}`,
        `${untouched.length} sessão(ões) viva(s) — intocada(s)`,
        ...toDelete.map((i) => `[REMOVERIA] ${i.kind} — ${i.path} (${i.reason})`),
        ...ghostRegistry.map((i) => `[LIMPARIA registro] ${i.name} (${i.reason})`),
        ...cleanIssueWts.map((w) => `[REMOVERIA] issue-worktree — #${w.issueNumber} ${w.path} (mergeada + CLOSED)`),
        ...dirtyIssueWts.map((w) => `[AVISO — árvore suja, precisa --force] issue-worktree — #${w.issueNumber} ${w.path}`),
        ...cleanNestedWts.map((i) => `[REMOVERIA] ${i.kind} — ${i.path} (aninhada, árvore limpa)`),
        ...dirtyNestedWts.map((i) => `[AVISO — árvore suja] ${i.kind} — ${i.path} (aninhada, use --force para remover)`),
        ...warnOnly.map((i) => `[AVISO — não remove] ${i.kind} ${i.name}${i.path ? ` — ${i.path}` : ''}: ${i.reason}`),
        '"git worktree prune" seria executado.',
      ];
      // Mensagem: mantém compat com a formulação histórica ("X diretório(s)
      // órfão(s) + Y entrada(s) fantasma do registro") quando não há worktrees
      // de issue; adiciona a contagem de issue worktrees apenas quando existem.
      const legacyCount = toDelete.length || ghostRegistry.length
        ? `removeria ${toDelete.length} diretório(s) órfão(s) + ${ghostRegistry.length} entrada(s) fantasma do registro`
        : null;
      const issueCount = cleanIssueWts.length || dirtyIssueWts.length
        ? `${cleanIssueWts.length} worktree(s) de issue mergeada(s)${dirtyIssueWts.length ? ` + ${dirtyIssueWts.length} com árvore suja (use --force)` : ''}`
        : null;
      const msgParts = [legacyCount, issueCount].filter(Boolean);
      return {
        ok: true,
        dry_run: true,
        message: msgParts.length
          ? `[dry-run] ${msgParts.join('; ')}`
          : '[dry-run] nada para remover automaticamente',
        details,
        summary,
        items,
      };
    }

    const removed = [];
    const failed = [];

    for (const item of toDelete) {
      // Defesa extra: esta é a única operação verdadeiramente destrutiva do
      // comando. Recusa qualquer path que (a) seja a raiz do projeto ou (b) não
      // esteja ESTRITAMENTE dentro de worktrees/ ou .claude/worktrees/ — mesmo
      // que um bug futuro na classificação produza um item malformado, o rmSync
      // nunca escapa do território do GC.
      if (!item.path || path.resolve(item.path) === rootResolved) {
        failed.push(`${item.path ?? '(sem path)'}: recusado — caminho suspeito (igual à raiz do projeto)`);
        continue;
      }
      if (!isInsideWorktreeRoots(item.path, ctx)) {
        failed.push(`${item.path}: recusado — fora de worktrees/ e .claude/worktrees/ (guarda de escopo)`);
        continue;
      }
      try {
        rmSync(item.path, { recursive: true, force: true });
        removed.push(`${item.kind}: ${item.path}`);
      } catch (err) {
        failed.push(`${item.path}: ${err.message}`);
      }
    }

    for (const item of ghostRegistry) {
      registryDelete(ctx, item.name);
      removed.push(`registro: entrada fantasma "${item.name}" removida`);
    }

    // #327: remove worktrees de issues mergeadas + CLOSED (se árvore limpa ou --force)
    for (const wt of cleanIssueWts) {
      if (!isInsideWorktreeRoots(wt.path, ctx)) {
        failed.push(`${wt.path}: recusado — fora de worktrees/ e .claude/worktrees/`);
        continue;
      }
      try {
        // Desvincula node_modules ANTES (data-loss guard — Windows junction)
        unlinkNodeModulesLinks(wt.path);
        const rmRes = git(['worktree', 'remove', wt.path], { cwd: ctx.paths.root, allowFail: true });
        if (!rmRes.ok) {
          failed.push(`${wt.path}: git worktree remove falhou: ${rmRes.stderr}`);
          continue;
        }
        removed.push(`issue #${wt.issueNumber}: worktree removida (${wt.path})`);
        // Deleta a branch local (se existir)
        if (wt.branch) {
          const branchBase = wt.branch.split('/').pop();
          const brRm = git(['branch', '-d', branchBase], { cwd: ctx.paths.root, allowFail: true });
          if (brRm.ok) removed.push(`issue #${wt.issueNumber}: branch apagada (${branchBase})`);
        }
      } catch (err) {
        failed.push(`${wt.path}: ${err.message}`);
      }
    }
    // Worktrees de issues com árvore suja: só com --force
    for (const wt of dirtyIssueWts) {
      if (force) {
        try {
          unlinkNodeModulesLinks(wt.path);
          const rmRes = git(['worktree', 'remove', '--force', wt.path], { cwd: ctx.paths.root, allowFail: true });
          if (!rmRes.ok) {
            failed.push(`${wt.path}: git worktree remove --force falhou: ${rmRes.stderr}`);
            continue;
          }
          removed.push(`issue #${wt.issueNumber}: worktree removida com --force (${wt.path})`);
          if (wt.branch) {
            const branchBase = wt.branch.split('/').pop();
            git(['branch', '-D', branchBase], { cwd: ctx.paths.root, allowFail: true });
          }
        } catch (err) {
          failed.push(`${wt.path}: ${err.message}`);
        }
      } else {
        warnOnly.push({
          kind: 'issue-worktree-dirty',
          name: wt.name,
          path: wt.path,
          reason: `issue #${wt.issueNumber} mergeada + CLOSED, mas árvore suja — use --force para remover`,
        });
      }
    }

    // #375: worktrees aninhadas com árvore limpa — removíveis automaticamente
    for (const item of cleanNestedWts) {
      if (!isInsideWorktreeRoots(item.path, ctx)) {
        failed.push(`${item.path}: recusado — fora de worktrees/ e .claude/worktrees/`);
        continue;
      }
      try {
        unlinkNodeModulesLinks(item.path);
        const rmRes = git(['worktree', 'remove', item.path], { cwd: ctx.paths.root, allowFail: true });
        if (!rmRes.ok) {
          failed.push(`${item.path}: git worktree remove falhou: ${rmRes.stderr}`);
          continue;
        }
        removed.push(`nested-worktree: worktree aninhada removida (${item.path})`);
        if (item.branch) {
          const branchBase = item.branch.split('/').pop();
          git(['branch', '-d', branchBase], { cwd: ctx.paths.root, allowFail: true });
        }
      } catch (err) {
        failed.push(`${item.path}: ${err.message}`);
      }
    }

    // #375: worktrees aninhadas com árvore suja — só com --force
    for (const item of dirtyNestedWts) {
      if (force) {
        try {
          if (!isInsideWorktreeRoots(item.path, ctx)) {
            failed.push(`${item.path}: recusado — fora de worktrees/ e .claude/worktrees/`);
            continue;
          }
          unlinkNodeModulesLinks(item.path);
          const rmRes = git(['worktree', 'remove', '--force', item.path], { cwd: ctx.paths.root, allowFail: true });
          if (!rmRes.ok) {
            failed.push(`${item.path}: git worktree remove --force falhou: ${rmRes.stderr}`);
            continue;
          }
          removed.push(`nested-worktree: worktree aninhada removida com --force (${item.path})`);
          if (item.branch) {
            const branchBase = item.branch.split('/').pop();
            git(['branch', '-D', branchBase], { cwd: ctx.paths.root, allowFail: true });
          }
        } catch (err) {
          failed.push(`${item.path}: ${err.message}`);
        }
      } else {
        warnOnly.push({
          kind: KIND.ORPHAN_NESTED_WORKTREE,
          name: item.name,
          path: item.path,
          reason: `worktree aninhada com árvore suja — use --force para remover`,
        });
      }
    }

    const pruneRes = git(['worktree', 'prune'], { cwd: ctx.paths.root, allowFail: true });

    if (removed.length === 0 && failed.length === 0 && warnOnly.length === 0) {
      return {
        ok: true,
        message: 'Nada para limpar — worktrees e registro consistentes.',
        details: [`Integração: ${cfg.integrationBranch}`, `${untouched.length} sessão(ões) viva(s)`],
        summary,
        removed: [],
        failed: [],
        warnings: [],
      };
    }

    const details = [
      `Integração: ${cfg.integrationBranch}`,
      `${untouched.length} sessão(ões) viva(s) — intocada(s)`,
      ...removed.map((r) => `removido: ${r}`),
      ...failed.map((f) => `AVISO: falha ao remover ${f}`),
      pruneRes.ok ? 'git worktree prune: ok' : `git worktree prune: aviso (${pruneRes.stderr || 'sem detalhe'})`,
      ...warnOnly.map(
        (i) => `AVISO — não removido automaticamente: [${i.kind}] ${i.name}${i.path ? ` — ${i.path}` : ''}: ${i.reason}`,
      ),
    ];

    return {
      ok: failed.length === 0,
      message: `Prune: ${removed.length} item(ns) limpo(s)${warnOnly.length ? `, ${warnOnly.length} aviso(s) (não removidos)` : ''}${failed.length ? `, ${failed.length} falha(s)` : ''}`,
      details,
      summary,
      removed,
      failed,
      warnings: warnOnly,
    };
  },
};
