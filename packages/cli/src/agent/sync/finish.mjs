/**
 * agent/sync/finish.mjs — Integra a branch do agente e encerra.
 *
 * Comando: prismanage agent sync finish <nome> [--dry-run] [--force]
 *
 * Igual ao merge, mas em caso de integração concluída remove a worktree e
 * apaga a branch. Se a branch de integração estiver em uso (status 'pending'),
 * NÃO encerra — o trabalho fica preservado pra integração manual.
 */

import { join } from 'node:path';
import { rmSync, existsSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import {
  validateName,
  branchExists,
  branchName,
  worktreePath,
  worktreeStatus,
  previewMerge,
  mergeAgent,
  teardownAgent,
  agentConfig,
} from '../lib/worktree.mjs';
import { readOwnerNonce, revokeSession } from '../lib/session.mjs';

function runDocsCheckConventions(repoRoot) {
  const res = spawnSync(
    'node',
    [join(repoRoot, 'packages/cli/bin/prismanage.mjs'), 'docs', 'check', 'conventions', '--json'],
    { cwd: repoRoot, encoding: 'utf-8', timeout: 30000 }
  );
  const output = res.stdout?.trim() || '';
  if (!output) {
    return { ok: false, status: 'error', message: 'Não foi possível rodar docs check conventions' };
  }
  try {
    const data = JSON.parse(output);
    return { ok: data.status !== 'error', status: data.status, message: data.results?.[0]?.message ?? '' };
  } catch {
    return { ok: false, status: 'error', message: 'Falha ao parsear resultado de docs check conventions' };
  }
}

export default {
  name: 'agent-sync-finish',
  description: 'Integra a branch do agente e encerra (remove worktree + apaga branch)',
  when: ['manual'],
  supports_dry_run: true,

  async run(ctx) {
    const name = ctx.args.positional[0];
    const { dryRun, flags } = ctx.args;
    const { log, paths } = ctx;
    const force = flags.force === true;
    const cfg = agentConfig(ctx);

    const nameErr = validateName(name);
    if (nameErr) return { ok: false, message: nameErr, fix_hint: 'Uso: prismanage agent sync finish <nome> [--dry-run] [--force]' };

    const branch = branchName(ctx, name);
    if (!branchExists(ctx, branch)) {
      return { ok: false, message: `Agente "${name}" não tem branch ${branch}.`, fix_hint: 'Veja: prismanage agent check list' };
    }

    const wtSt = worktreeStatus(ctx, worktreePath(ctx, name));
    if (wtSt.exists && !wtSt.clean && !force) {
      return {
        ok: false,
        message: `Worktree de "${name}" tem mudanças não-commitadas.`,
        details: [`staged ${wtSt.staged} · modificados ${wtSt.modified} · novos ${wtSt.untracked}`],
        fix_hint: 'Commite na worktree antes de encerrar, ou use --force pra descartar as pendências.',
      };
    }

    // ── Gate de documentação ───────────────────────────────────────────────────
    // docs check conventions deve passar (sem error) antes de integrar.
    const docsCheck = runDocsCheckConventions(ctx.paths.root);
    if (!docsCheck.ok) {
      return {
        ok: false,
        message: `Documentação não passou em conventions (${docsCheck.status}): ${docsCheck.message}`,
        fix_hint: 'Corrija as violações de docs antes de encerrar: prismanage docs check conventions',
      };
    }
    if (docsCheck.status === 'warn') {
      log.warn('docs check conventions reportou avisos, mas nenhum error — prosseguindo.');
    }

    if (dryRun) {
      const p = previewMerge(ctx, name);
      return {
        ok: p.cleanlyMerges,
        dry_run: true,
        message: p.cleanlyMerges
          ? `[dry-run] ${branch} integraria em ${cfg.integrationBranch} e a worktree seria removida`
          : `[dry-run] ${p.conflicts.length} conflito(s) — encerramento bloqueado`,
        details: p.cleanlyMerges
          ? ['Merge limpo previsto', `Removeria a worktree ${worktreePath(ctx, name)} e a branch ${branch}`]
          : p.conflicts,
        fix_hint: p.cleanlyMerges ? null : 'Resolva os conflitos antes de encerrar.',
      };
    }

    const r = mergeAgent(ctx, name);

    if (r.status === 'conflict') {
      return {
        ok: false,
        message: `Conflito ao integrar ${branch} (${r.conflicts.length} arquivo(s)). Nada foi removido.`,
        details: r.conflicts,
        fix_hint: 'Resolva os conflitos e tente de novo.',
      };
    }
    if (r.status === 'pending') {
      return {
        ok: true,
        message: `Merge LIMPO, mas ${r.integrationBranch} está checked-out — agente NÃO encerrado (trabalho preservado).`,
        details: [
          `Modelo master-fixo: detache o dir principal p/ liberar o ref e encerre —`,
          `  prismanage agent sync detach        (na aba principal)`,
          `  prismanage agent sync finish ${name}`,
        ],
        fix_hint: `Rode "prismanage agent sync detach" no dir principal p/ que ${r.integrationBranch} nunca segure o ref.`,
      };
    }

    // Revoga o nonce da sessão antes de remover (a worktree ainda existe aqui).
    const nonce = readOwnerNonce(join(worktreePath(ctx, name)));
    if (nonce) revokeSession(nonce);

    // Pós-merge a branch já está integrada com segurança → força a remoção
    // (o HEAD principal pode não ser a branch de integração, o que faria o -d falhar).
    const wtPath = worktreePath(ctx, name);
    const done = teardownAgent(ctx, name, { deleteBranch: true, force: true });

    // Apaga o diretório físico da worktree do disco (best-effort).
    // `git worktree remove` pode deixar o diretório se houver node_modules ou locks.
    if (existsSync(wtPath)) {
      try {
        rmSync(wtPath, { recursive: true, force: true });
        done.push(`diretório removido do disco: ${wtPath}`);
      } catch (err) {
        done.push(`AVISO: diretório não removido do disco (${wtPath}): ${err.message}. Remova manualmente: rm -rf "${wtPath}"`);
      }
    }

    return {
      ok: true,
      message: `Agente "${name}" encerrado — integrado em ${r.integrationBranch} (${r.sha?.slice(0, 8)})`,
      details: done,
      sha: r.sha,
    };
  },
};
