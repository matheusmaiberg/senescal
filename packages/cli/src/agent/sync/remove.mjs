/**
 * agent/sync/remove.mjs — Descarta um agente SEM integrar.
 *
 * Comando: senescal agent sync remove <nome> [--force]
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
  agentConfig,
  listAgents,
  listSessions,
} from '../lib/worktree.mjs';
import { readOwnerNonce, revokeSession } from '../lib/session.mjs';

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

    const nameErr = validateName(rawName);
    if (nameErr) return { ok: false, message: nameErr, fix_hint: 'Uso: senescal agent sync remove <nome> [--force]' };

    // Canonicaliza na entrada ("42" → "issue-42", como o start) ANTES de derivar
    // branch/worktreePath e de buscar em listAgents — senão `remove 42` não acha
    // o agente criado como agent/issue-42.
    const name = canonicalAgentName(rawName);

    // Fonte do teardown é SÓ listAgents (fronteira de segurança D-01): remove
    // nunca alcança uma worktree fora de worktrees/.
    const agent = listAgents(ctx).find((a) => a.name === name);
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

    const branch = branchName(ctx, name);
    const ab = branchExists(ctx, branch) ? aheadBehind(ctx, branch, cfg.integrationBranch) : { ahead: 0, behind: 0 };
    const wtSt = worktreeStatus(ctx, worktreePath(ctx, name));

    const unmerged = ab.ahead > 0;
    const dirty = wtSt.exists && !wtSt.clean;

    if ((unmerged || dirty) && !force) {
      const reasons = [];
      if (unmerged) reasons.push(`${ab.ahead} commit(s) não integrado(s) em ${cfg.integrationBranch}`);
      if (dirty) reasons.push(`mudanças não-commitadas (${wtSt.staged}s/${wtSt.modified}m/${wtSt.untracked}u)`);
      return {
        ok: false,
        message: `"${name}" tem trabalho que seria PERDIDO: ${reasons.join('; ')}.`,
        fix_hint: `Para integrar: senescal agent sync finish ${name}. Para descartar mesmo assim: --force.`,
      };
    }

    if (dryRun) {
      return {
        ok: true,
        dry_run: true,
        message: `[dry-run] descartaria o agente "${name}"`,
        details: [
          `Removeria a worktree ${worktreePath(ctx, name)} e a branch ${branch}`,
          unmerged ? `Perderia ${ab.ahead} commit(s)!` : null,
        ].filter(Boolean),
      };
    }

    // Revoga o nonce antes de remover a worktree (ordem importa: revoga mesmo se
    // a worktree já não existir no disco).
    const nonce = readOwnerNonce(join(worktreePath(ctx, name)));
    if (nonce) revokeSession(nonce);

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

    return { ok: true, message: `Agente "${name}" descartado.`, details: done };
  },
};
