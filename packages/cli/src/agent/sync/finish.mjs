/**
 * agent/sync/finish.mjs — Integra a branch do agente e encerra.
 *
 * Comando: senescal agent sync finish <nome> [--dry-run] [--force]
 *
 * Igual ao merge, mas em caso de integração concluída remove a worktree e
 * apaga a branch. Se a branch de integração estiver em uso (status 'pending'),
 * NÃO encerra — o trabalho fica preservado pra integração manual.
 */

import { join } from 'node:path';
import { rmSync, existsSync } from 'node:fs';
import {
  validateName,
  canonicalAgentName,
  branchExists,
  branchName,
  worktreePath,
  worktreeStatus,
  previewMerge,
  mergeAgent,
  teardownAgent,
  unlinkDeepDirLinks,
  agentConfig,
  isBranchCheckedOut,
  listWorktrees,
  sameDir,
  readRegistry,
  git,
} from '../lib/worktree.mjs';
import { readOwnerNonce, revokeSession } from '../lib/session.mjs';
import { runPlugin } from '../../_engine/runner.mjs';

/** Aceita o id prefixado como o `check list` exibe ("agent/foo" → "foo"). */
function stripBranchPrefix(raw, cfg) {
  const s = String(raw ?? '');
  return cfg.branchPrefix && s.startsWith(cfg.branchPrefix) ? s.slice(cfg.branchPrefix.length) : s;
}

/**
 * Equivalência numérica entre nomes de issue: o `start` PRESERVA zeros à
 * esquerda ("042" → issue-042), então "42", "042" e "issue-042" têm de
 * resolver para o MESMO agente existente — casa por número contra as
 * branches reais, não por padding. Match exato sempre vence.
 */
function resolveExistingName(ctx, cfg, canonical) {
  if (branchExists(ctx, branchName(ctx, canonical))) return canonical;
  const m = /^issue-0*(\d+)$/.exec(canonical);
  if (!m) return canonical;
  const res = git(['branch', '--list', `${cfg.branchPrefix}*`], { cwd: ctx.paths.root, allowFail: true });
  if (!res.ok) return canonical;
  for (const line of res.stdout.split('\n')) {
    // Branch checked-out em outra worktree vem prefixada com '+', a atual com '*'.
    const b = line.trim().replace(/^[*+]\s*/, '');
    if (!b.startsWith(cfg.branchPrefix)) continue;
    const n = b.slice(cfg.branchPrefix.length);
    const mm = /^issue-0*(\d+)$/.exec(n);
    if (mm && mm[1] === m[1]) return n;
  }
  return canonical;
}

async function runDocsCheckConventions() {
  const res = await runPlugin('docs', 'check', 'conventions', [], { jsonMode: true });
  return { ok: res.status !== 'error', status: res.status, message: res.results?.[0]?.message ?? '' };
}

export default {
  name: 'agent-sync-finish',
  description: 'Integra a branch do agente e encerra (remove worktree + apaga branch)',
  when: ['manual'],
  supports_dry_run: true,

  async run(ctx) {
    const rawName = ctx.args.positional[0];
    const { dryRun, flags } = ctx.args;
    const { log } = ctx;
    const force = flags.force === true;
    const cfg = agentConfig(ctx);

    const stripped = stripBranchPrefix(rawName, cfg);
    const nameErr = validateName(stripped);
    if (nameErr) return { ok: false, message: nameErr, fix_hint: 'Uso: senescal agent sync finish <nome> [--dry-run] [--force]' };

    // Canonicaliza na entrada ("42" → "issue-42", como o start) ANTES de derivar
    // branch/worktreePath — senão `finish 42` procura a branch inexistente agent/42.
    // O alias sem zeros cobre o inverso (start "042" criou issue-042).
    const canonical = canonicalAgentName(stripped);
    const name = resolveExistingName(ctx, cfg, canonical);

    const branch = branchName(ctx, name);
    if (!branchExists(ctx, branch)) {
      return { ok: false, message: `Agente "${name}" não tem branch ${branch}.`, fix_hint: 'Veja: senescal agent check list' };
    }

    const wtPath = worktreePath(ctx, name);

    // Se a worktree REAL da branch está FORA de worktrees/<nome>, operar no
    // path derivado integraria e deletaria o registry reportando "encerrado"
    // com branch+worktree vivos (branch -D falha em branch checked-out).
    // Recusa ANTES de qualquer merge — nada foi integrado ainda.
    const realWt = listWorktrees(ctx).find((w) => w.branch === branch);
    if (realWt && !sameDir(realWt.path, wtPath)) {
      return {
        ok: false,
        message: `A worktree real de "${name}" está em ${realWt.path}, fora do path esperado ${wtPath} — este comando não a alcança.`,
        fix_hint: `Mova-a para ${wtPath} (git worktree move) ou encerre à mão: git worktree remove "${realWt.path}"`,
      };
    }

    const wtSt = worktreeStatus(ctx, wtPath);
    if (wtSt.exists && !wtSt.clean && !force) {
      return {
        ok: false,
        ...(dryRun ? { dry_run: true } : {}),
        message: `Worktree de "${name}" tem mudanças não-commitadas.`,
        details: [`staged ${wtSt.staged} · modificados ${wtSt.modified} · novos ${wtSt.untracked}`],
        fix_hint: 'Commite na worktree antes de encerrar, ou use --force pra descartar as pendências.',
      };
    }

    // ── Gate de documentação ───────────────────────────────────────────────────
    // docs check conventions deve passar (sem error) antes de integrar.
    const docsCheck = await runDocsCheckConventions();
    if (!docsCheck.ok) {
      return {
        ok: false,
        ...(dryRun ? { dry_run: true } : {}),
        message: `Documentação não passou em conventions (${docsCheck.status}): ${docsCheck.message}`,
        fix_hint: 'Corrija as violações de docs antes de encerrar: senescal docs check conventions',
      };
    }
    if (docsCheck.status === 'warn') {
      log.warn('docs check conventions reportou avisos, mas nenhum error — prosseguindo.');
    }

    if (dryRun) {
      let p;
      try {
        p = previewMerge(ctx, name);
      } catch (err) {
        return {
          ok: false,
          dry_run: true,
          message: `[dry-run] Não foi possível prever a integração de ${branch} em ${cfg.integrationBranch}.`,
          details: [err.message],
          fix_hint: `Confira se a branch de integração "${cfg.integrationBranch}" existe localmente.`,
        };
      }
      if (!p.cleanlyMerges) {
        return {
          ok: false,
          dry_run: true,
          message: `[dry-run] ${p.conflicts.length} conflito(s) — encerramento bloqueado`,
          details: p.conflicts,
          fix_hint: 'Resolva os conflitos antes de encerrar.',
        };
      }
      // Preview limpo NÃO basta: com a integração checked-out o run real
      // para em 'pending' e não encerra nada — o dry-run não pode prometer
      // a remoção da worktree/branch nesse cenário.
      if (isBranchCheckedOut(ctx, cfg.integrationBranch)) {
        return {
          ok: true,
          dry_run: true,
          message: `[dry-run] ${branch} integra limpo em ${cfg.integrationBranch}, mas ${cfg.integrationBranch} está checked-out (pending) — NÃO encerraria nem removeria a worktree/branch`,
          details: [
            'Merge limpo previsto, integração pendente.',
            `Modelo master-fixo: detache o dir principal p/ liberar o ref e encerre —`,
            `  senescal agent sync detach        (na aba principal)`,
            `  senescal agent sync finish ${name}`,
          ],
          fix_hint: `Rode "senescal agent sync detach" no dir principal p/ que ${cfg.integrationBranch} nunca segure o ref.`,
        };
      }
      return {
        ok: true,
        dry_run: true,
        message: `[dry-run] ${branch} integraria em ${cfg.integrationBranch} e a worktree seria removida`,
        details: ['Merge limpo previsto', `Removeria a worktree ${wtPath} e a branch ${branch}`],
        fix_hint: null,
      };
    }

    let r;
    try {
      r = mergeAgent(ctx, name);
    } catch (err) {
      return {
        ok: false,
        message: `Falha ao integrar ${branch} em ${cfg.integrationBranch}: ${err.message}`,
        fix_hint: `Confira se a branch de integração "${cfg.integrationBranch}" existe localmente (veja: senescal agent check list). Nada foi removido.`,
      };
    }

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
          `  senescal agent sync detach        (na aba principal)`,
          `  senescal agent sync finish ${name}`,
        ],
        fix_hint: `Rode "senescal agent sync detach" no dir principal p/ que ${r.integrationBranch} nunca segure o ref.`,
      };
    }

    // Revoga o nonce da sessão antes de remover (a worktree ainda existe aqui).
    const nonce = readOwnerNonce(join(wtPath));
    if (nonce) revokeSession(nonce);

    // [data-loss guard] O merge já integrou (branch está segura na integração),
    // mas um junction profundo não desvinculado faria o teardown apagar o
    // node_modules do principal. Se sobrar junction, NÃO remove — o trabalho
    // integrado está salvo e o encerramento pode ser refeito após o unlink manual.
    const deep = unlinkDeepDirLinks(wtPath);
    if (deep.remaining.length) {
      return {
        ok: false,
        message: `Integrado em ${r.integrationBranch} (${r.sha?.slice(0, 8)}), mas junctions de node_modules não desvinculados em "${name}" — encerramento ABORTADO, nada removido.`,
        details: deep.remaining,
        sha: r.sha,
        fix_hint: 'Remova o(s) link(s) manualmente (unlink do junction, nunca recursivo) e rode o finish de novo.',
      };
    }

    // Pós-merge a branch já está integrada com segurança → força a remoção
    // (o HEAD principal pode não ser a branch de integração, o que faria o -d falhar).
    const done = teardownAgent(ctx, name, { deleteBranch: true, force: true });
    if (deep.unlinked.length) {
      done.push(`junction(s) desvinculados antes de remover: ${deep.unlinked.join(', ')}`);
    }

    // Apaga o diretório físico da worktree do disco (best-effort).
    // `git worktree remove` pode deixar o diretório se houver node_modules ou locks.
    // Re-desvincula antes: rmSync recursivo sobre junction seguiria o alvo.
    if (existsSync(wtPath)) {
      const again = unlinkDeepDirLinks(wtPath);
      if (!again.remaining.length) {
        try {
          rmSync(wtPath, { recursive: true, force: true });
          done.push(`diretório removido do disco: ${wtPath}`);
        } catch (err) {
          done.push(`AVISO: diretório não removido do disco (${wtPath}): ${err.message}. Remova manualmente: rm -rf "${wtPath}"`);
        }
      } else {
        done.push(`AVISO: junctions restantes não desvinculados: ${again.remaining.join(', ')}`);
      }
    }

    // Pós-condições honestas: o teardown engole falhas do git, então
    // "encerrado" só vale se branch, worktree e registry sumiram de verdade.
    git(['worktree', 'prune'], { cwd: ctx.paths.root, allowFail: true });
    if (branchExists(ctx, branch)) {
      git(['branch', '-D', branch], { cwd: ctx.paths.root, allowFail: true });
    }
    const pendencias = [];
    if (existsSync(wtPath)) pendencias.push(`worktree ainda existe: ${wtPath}`);
    if (listWorktrees(ctx).some((w) => w.path && sameDir(w.path, wtPath))) {
      pendencias.push(`git ainda lista a worktree: ${wtPath}`);
    }
    if (branchExists(ctx, branch)) pendencias.push(`branch ainda existe: ${branch}`);
    if (readRegistry(ctx).agents[name] !== undefined) pendencias.push(`registry ainda tem "${name}"`);
    if (pendencias.length) {
      return {
        ok: false,
        message: `Agente "${name}": integrado em ${r.integrationBranch} (${r.sha?.slice(0, 8)}), mas encerramento PARCIAL — algo sobreviveu (veja detalhes).`,
        details: [...done, ...pendencias],
        sha: r.sha,
        fix_hint: 'Feche processos na worktree do agente e conclua à mão: git worktree remove --force <path> && git branch -D <branch>',
      };
    }

    return {
      ok: true,
      message: `Agente "${name}" encerrado — integrado em ${r.integrationBranch} (${r.sha?.slice(0, 8)})`,
      details: done,
      sha: r.sha,
    };
  },
};
