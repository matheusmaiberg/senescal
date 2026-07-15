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
} from '../lib/worktree.mjs';
import { reconcileWorktrees, KIND } from '../lib/worktrees.mjs';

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

export default {
  name: 'agent-sync-prune',
  description:
    'GC seguro: remove dirs vazios/dangling em worktrees/ e .claude/worktrees/, roda git worktree prune, avisa (nunca apaga) worktrees git reais',
  when: ['manual'],
  supports_dry_run: true,

  async run(ctx) {
    const { dryRun } = ctx.args;
    const cfg = agentConfig(ctx);
    const rootResolved = path.resolve(ctx.paths.root);

    const { items, summary } = reconcileWorktrees(gatherGcInput(ctx));

    const toDelete = items.filter((i) => i.kind === KIND.ORPHAN_EMPTY || i.kind === KIND.ORPHAN_DANGLING);
    const ghostRegistry = items.filter((i) => i.kind === KIND.ORPHAN_REGISTRY);
    const warnOnly = items.filter(
      (i) =>
        i.kind === KIND.ORPHAN_UNTRACKED_WORKTREE ||
        i.kind === KIND.STALE ||
        i.kind === KIND.ORPHAN_DANGLING_GITLINK,
    );
    // Sessões vivas — nunca tocadas pelo prune (RAD-007): agentes prismanage
    // ativos + sessões do Claude Code. Reportadas como "intocadas", não como
    // resíduo nem aviso de limpeza.
    const untouched = items.filter((i) => i.kind === KIND.ACTIVE || i.kind === KIND.CLAUDE_SESSION);

    if (dryRun) {
      const details = [
        `Integração: ${cfg.integrationBranch}`,
        `${untouched.length} sessão(ões) viva(s) — intocada(s)`,
        ...toDelete.map((i) => `[REMOVERIA] ${i.kind} — ${i.path} (${i.reason})`),
        ...ghostRegistry.map((i) => `[LIMPARIA registro] ${i.name} (${i.reason})`),
        ...warnOnly.map((i) => `[AVISO — não remove] ${i.kind} ${i.name}${i.path ? ` — ${i.path}` : ''}: ${i.reason}`),
        '"git worktree prune" seria executado.',
      ];
      return {
        ok: true,
        dry_run: true,
        message:
          toDelete.length || ghostRegistry.length
            ? `[dry-run] removeria ${toDelete.length} diretório(s) órfão(s) + ${ghostRegistry.length} entrada(s) fantasma do registro`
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
