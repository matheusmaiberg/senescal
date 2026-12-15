/**
 * agent/sync/remove.mjs — Descarta um agente SEM integrar.
 *
 * Comando: senescal agent sync remove <nome> [--dry-run] [--force]
 *
 * Remove a worktree e apaga a branch, abandonando o trabalho. Protege contra
 * perda acidental: recusa se houver commits não integrados ou mudanças
 * não-commitadas, a menos de --force.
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
  aheadBehind,
  teardownAgent,
  unlinkDeepDirLinks,
  agentConfig,
  listAgents,
  listSessions,
  listWorktrees,
  sameDir,
  readRegistry,
  git,
} from '../lib/worktree.mjs';
import { readOwnerNonce, revokeSession } from '../lib/session.mjs';

/** Aceita o id prefixado como o `check list` exibe ("agent/foo" → "foo"). */
function stripBranchPrefix(raw, cfg) {
  const s = String(raw ?? '');
  return cfg.branchPrefix && s.startsWith(cfg.branchPrefix) ? s.slice(cfg.branchPrefix.length) : s;
}

/**
 * Equivalência numérica entre nomes de issue: o `start` PRESERVA zeros à
 * esquerda ("042" → issue-042), então "42", "042" e "issue-042" têm de
 * resolver para o MESMO agente existente — casa por número, não por padding.
 */
function sameIssueNumber(a, b) {
  const ma = /^issue-0*(\d+)$/.exec(a);
  const mb = /^issue-0*(\d+)$/.exec(b);
  return !!ma && !!mb && ma[1] === mb[1];
}

export default {
  name: 'agent-sync-remove',
  description: 'Descarta um agente (remove worktree + branch) SEM integrar — abandona o trabalho',
  when: ['manual'],
  supports_dry_run: true,

  async run(ctx) {
    const rawName = ctx.args.positional[0];
    const { dryRun, flags } = ctx.args;
    const force = flags.force === true;
    const cfg = agentConfig(ctx);

    const stripped = stripBranchPrefix(rawName, cfg);
    const nameErr = validateName(stripped);
    if (nameErr) return { ok: false, message: nameErr, fix_hint: 'Uso: senescal agent sync remove <nome> [--dry-run] [--force]' };

    // Canonicaliza na entrada ("42" → "issue-42", como o start) ANTES de derivar
    // branch/worktreePath e de buscar em listAgents — senão `remove 42` não acha
    // o agente criado como agent/issue-42. O alias sem zeros cobre o caminho
    // inverso ("042" no start criou issue-042; `remove 42` tem de achá-lo).
    const canonical = canonicalAgentName(stripped);
    const agents = listAgents(ctx);
    let agent = agents.find((a) => a.name === canonical)
      ?? agents.find((a) => sameIssueNumber(a.name, canonical));
    let name = agent ? agent.name : canonical;

    // Fonte do teardown é SÓ listAgents (fronteira de segurança D-01): remove
    // nunca alcança uma worktree fora de worktrees/.
    if (!agent) {
      // Diagnóstico (RAD-010): o nome não é agente senescal, mas pode ser uma
      // sessão viva do Claude Code — recusa explícita em vez de "não encontrado"
      // enganoso, sem tocar worktree/branch/registry. Best-effort: se o
      // diagnóstico falhar, cai no "não encontrado" padrão (nunca crasha o remove).
      let claude = null;
      try {
        claude = listSessions(ctx).find((s) => s.source === 'claude-code' && s.name === name);
      } catch { /* diagnóstico best-effort */ }
      if (claude) {
        return {
          ok: false,
          message: `"${name}" é uma sessão do Claude Code (${claude.id}), não um agente senescal — este comando não a gerencia.`,
          fix_hint: `Encerre pela própria sessão do Claude Code, ou remova a worktree à mão: git worktree remove "${claude.path}"`,
        };
      }
      return { ok: false, message: `Agente não encontrado: ${name}`, fix_hint: 'Veja: senescal agent check list' };
    }

    const wtPath = worktreePath(ctx, name);

    // D-01 reforçado: se a worktree REAL do agente (listAgents/find pela branch)
    // está FORA de worktrees/<nome>, o path derivado não é o dela — operar nele
    // apagaria o registry e reportaria "descartado" com branch+worktree vivos.
    if (!agent.orphan && agent.path && !sameDir(agent.path, wtPath)) {
      return {
        ok: false,
        message: `A worktree real de "${name}" está em ${agent.path}, fora do path esperado ${wtPath} — este comando não a alcança (D-01).`,
        fix_hint: `Remova manualmente: git worktree remove "${agent.path}" && git branch -D ${branchName(ctx, name)}`,
      };
    }

    const branch = branchName(ctx, name);
    // "Não integrado" se mede contra a BASE do agente (agent.base, ex.: develop),
    // não contra a branch de integração: um tip já absorvido pela base nada perde.
    const base = agent.base || cfg.integrationBranch;
    const hasBranch = branchExists(ctx, branch);
    let ab = { ahead: 0, behind: 0 };
    let baseMissing = false;
    if (hasBranch) {
      // aheadBehind devolve {0,0} no erro do git (ref inexistente) — fail-OPEN:
      // sem esta checagem, base sumida liberava descarte de commit não-integrado.
      const refOk = git(['rev-parse', '--verify', '--quiet', `${base}^{commit}`], {
        cwd: ctx.paths.root, allowFail: true,
      }).ok;
      if (!refOk) baseMissing = true;
      else ab = aheadBehind(ctx, branch, base);
    }
    const wtSt = worktreeStatus(ctx, wtPath);

    const unmerged = hasBranch && (baseMissing || ab.ahead > 0);
    const dirty = wtSt.exists && !wtSt.clean;

    if ((unmerged || dirty) && !force) {
      const reasons = [];
      if (baseMissing) reasons.push(`base "${base}" não encontrada — não dá pra confirmar o que está integrado`);
      else if (unmerged) reasons.push(`${ab.ahead} commit(s) não integrado(s) em ${base}`);
      if (dirty) reasons.push(`mudanças não-commitadas (${wtSt.staged}s/${wtSt.modified}m/${wtSt.untracked}u)`);
      return {
        ok: false,
        ...(dryRun ? { dry_run: true } : {}),
        message: dryRun
          ? `[dry-run] "${name}" seria bloqueado sem --force: tem trabalho que seria PERDIDO (${reasons.join('; ')}).`
          : `"${name}" tem trabalho que seria PERDIDO: ${reasons.join('; ')}.`,
        details: [unmerged && !baseMissing ? `Perderia ${ab.ahead} commit(s)!` : null].filter(Boolean),
        fix_hint: `Para integrar: senescal agent sync finish ${name}. Para descartar mesmo assim: --force.`,
      };
    }

    if (dryRun) {
      return {
        ok: true,
        dry_run: true,
        message: `[dry-run] descartaria o agente "${name}"`,
        details: [
          `Removeria a worktree ${wtPath} e a branch ${branch}`,
          baseMissing
            ? `Base "${base}" não encontrada — integrados DESCONHECIDOS!`
            : unmerged ? `Perderia ${ab.ahead} commit(s)!` : null,
        ].filter(Boolean),
      };
    }

    // Revoga o nonce antes de remover a worktree (ordem importa: revoga mesmo se
    // a worktree já não existir no disco).
    const nonce = readOwnerNonce(join(wtPath));
    if (nonce) revokeSession(nonce);

    // [data-loss guard] Junctions profundas fora do alcance do teardown: se
    // alguma não desvincular, ABORTA — prosseguir faria o git remove seguir
    // o link e apagar o alvo no dir principal.
    const deep = unlinkDeepDirLinks(wtPath);
    if (deep.remaining.length) {
      return {
        ok: false,
        message: `Não foi possível desvincular junction(s) de node_modules em "${name}" — remover agora apagaria o alvo no principal; nada foi removido.`,
        details: deep.remaining,
        fix_hint: 'Remova o(s) link(s) manualmente (unlink do junction, nunca recursivo) e rode o remove de novo.',
      };
    }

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

    // Pós-condições honestas: o teardown engole falhas do git (worktree não
    // removida, branch checked-out não apagada), então "descartado" só vale
    // se branch, worktree e registry sumiram de verdade — senão é parcial.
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
        message: `Agente "${name}": remoção PARCIAL — algo sobreviveu (veja detalhes).`,
        details: [...done, ...pendencias],
        fix_hint: 'Feche processos na worktree do agente e conclua à mão: git worktree remove --force <path> && git branch -D <branch>',
      };
    }

    return { ok: true, message: `Agente "${name}" descartado.`, details: done };
  },
};
