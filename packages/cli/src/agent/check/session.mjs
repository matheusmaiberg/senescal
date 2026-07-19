/**
 * agent/check/session.mjs — Guardrail anti-colisao de multiplas sessoes.
 *
 * Detecta o risco de 2+ sessoes do Claude Code atropelarem-se no MESMO working
 * dir. O sinal de risco e: estar no working dir PRINCIPAL (nao numa worktree
 * isolada em worktrees/) e ele estar (a) numa branch protegida, (b) sujo, ou
 * (c) atras da branch de integracao. Nessa situacao a recomendacao e trabalhar
 * numa worktree dedicada (1 sessao por working dir).
 *
 * Degrada gracioso: se nao for repo git / sem origin / offline, retorna ok.
 *
 * Comando: prismanage agent check session [--json] [--fast]
 *   --fast  pula o `git fetch` (sem rede) — usado pelo hook PreToolUse.
 *           Sem --fast faz fetch — usado pelo hook SessionStart.
 *
 * severity: 'warn'
 * when: ['manual']
 */

import nodePath from 'node:path';
import { git, gitConfig, isDirty, behindCount } from '#lib/git';
import {
  agentConfig,
  listWorktrees,
  isBranchCheckedOut,
  listSessions,
  mainWorktreePath,
} from '../lib/worktree.mjs';
import { createSessionRegistry } from '../lib/session-registry.mjs';

/**
 * Resumo de sessões ativas por source (RAD-009), da fonte única listSessions.
 * Best-effort: qualquer erro degrada para zeros — este check nunca deve lançar.
 */
function sessionsSummary(ctx) {
  try {
    const all = listSessions(ctx);
    return {
      prismanage: all.filter((s) => s.source === 'prismanage').length,
      claude: all.filter((s) => s.source === 'claude-code').length,
    };
  } catch {
    return { prismanage: 0, claude: 0 };
  }
}

/**
 * Identidades ativas (TG-16): sessões registradas em `.prismanage/sessions.json`
 * com persona atribuída por round-robin. Read-only aqui — registro/remoção
 * vivem em `agent sync session`. Best-effort: erro degrada para lista vazia —
 * este check nunca deve lançar.
 * @returns {Array<{ id: string, persona: string, persona_name: string, provider: string }>}
 */
function identitySessions(ctx) {
  try {
    return createSessionRegistry(mainWorktreePath(ctx), ctx.config)
      .list()
      .map((s) => ({
        id: s.id,
        persona: s.persona,
        persona_name: s.persona_name,
        provider: s.provider,
      }));
  } catch {
    return [];
  }
}

const PROTECTED = ['master', 'main', 'deploy'];

export default {
  name: 'agent-check-session',
  description:
    'Detecta risco de colisao multi-sessao no working dir (dir principal sujo/atras/branch protegida)',
  severity: 'warn',
  when: ['manual'],

  async run(ctx) {
    const fast = !!ctx.args.flags.fast;
    const cfg = agentConfig(ctx);
    const root = ctx.paths.root;

    // Sem repo git -> nada a checar.
    const inside = git(['rev-parse', '--is-inside-work-tree'], { cwd: root, allowFail: true });
    if (!inside.ok || inside.stdout !== 'true') {
      return {
        ok: true,
        message: 'Nao e um repositorio git — sem risco de colisao',
        details: [],
        sessions: { prismanage: 0, claude: 0 },
        identities: [],
        fix_hint: null,
        open_questions: [],
      };
    }

    // Este working dir e a worktree PRINCIPAL? (1a entrada do worktree list = main)
    const wts = listWorktrees(ctx);
    const isMain = wts.length > 0 && nodePath.resolve(wts[0].path) === nodePath.resolve(root);

    // Branch atual (ou 'HEAD' se detached).
    const branchRes = git(['rev-parse', '--abbrev-ref', 'HEAD'], { cwd: root, allowFail: true });
    const branch = branchRes.ok && branchRes.stdout ? branchRes.stdout : 'HEAD';

    const dirt = isDirty(root);
    const remote = gitConfig(ctx).remote;
    // SessionStart (sem --fast) faz fetch; PreToolUse (--fast) usa o ref local.
    const behind = behindCount(cfg.integrationBranch, { cwd: root, remote, fetch: !fast });
    const onProtected = PROTECTED.includes(branch);
    const detached = branch === 'HEAD';

    // Integracao com checkout em OUTRA worktree (ex.: master numa aba paralela)?
    const integrationElsewhere = isBranchCheckedOut(ctx, cfg.integrationBranch, root);

    const risk = isMain && (onProtected || dirt.dirty || behind > 0);

    if (!risk) {
      return {
        ok: true,
        message: isMain
          ? 'Sem risco de colisao neste working dir (principal limpo e em dia)'
          : 'Sem risco de colisao neste working dir (worktree isolada)',
        details: [
          `worktree: ${isMain ? 'principal' : 'isolada'} (${root})`,
          `branch: ${branch}`,
          `sujo: ${dirt.dirty ? `sim (${dirt.staged}s/${dirt.modified}m/${dirt.untracked}u)` : 'nao'}`,
          `atras de ${cfg.integrationBranch}: ${behind}`,
        ],
        signals: { isMain, dirty: dirt.dirty, behind, onProtected, detached, branch },
        sessions: sessionsSummary(ctx),
        identities: identitySessions(ctx),
        fix_hint: null,
        open_questions: [],
      };
    }

    const reasons = [];
    if (onProtected) reasons.push(`branch protegida (${branch})`);
    if (dirt.dirty) reasons.push(`arvore suja (${dirt.count} arquivo(s))`);
    if (behind > 0) reasons.push(`${behind} commit(s) atras de ${cfg.integrationBranch}`);

    // fix_hint contextual (modelo master-fixo):
    //  - sujo               → o trabalho não commitado deve ir p/ uma worktree isolada;
    //  - master attached    → detache o dir principal p/ liberar o ref aos merges;
    //  - detached + atrás   → master avançou (merges); refresh re-detachando;
    //  - feature attached    → não é o lugar de trabalhar no modelo: vá p/ worktree.
    let fixHint;
    if (dirt.dirty) {
      fixHint = 'Trabalhe numa worktree isolada: prismanage agent sync start <nome> (1 sessao por working dir).';
    } else if (onProtected) {
      fixHint = `Modelo master-fixo: detache o dir principal p/ liberar ${branch} aos merges de agente: prismanage agent sync detach.`;
    } else if (detached) {
      fixHint = `${cfg.integrationBranch} avançou — atualize a árvore principal: prismanage agent sync detach.`;
    } else {
      fixHint = `O dir principal está numa feature branch atrás de ${cfg.integrationBranch} — mova o trabalho p/ uma worktree isolada: prismanage agent sync start <nome>.`;
    }

    return {
      ok: false,
      message: `Risco de colisao multi-sessao no working dir principal: ${reasons.join(', ')}`,
      details: [
        `working dir principal: ${root}`,
        `branch: ${branch}${onProtected ? ' (protegida)' : detached ? ' (detached)' : ''}`,
        `sujo: ${dirt.dirty ? `sim (${dirt.staged}s/${dirt.modified}m/${dirt.untracked}u)` : 'nao'}`,
        `atras de ${cfg.integrationBranch}: ${behind}${fast ? ' (sem fetch)' : ''}`,
        `${cfg.integrationBranch} em checkout em outra worktree: ${integrationElsewhere ? 'sim' : 'nao'}`,
      ],
      signals: { isMain, dirty: dirt.dirty, behind, onProtected, detached, branch },
      sessions: sessionsSummary(ctx),
      identities: identitySessions(ctx),
      fix_hint: fixHint,
      open_questions: [],
    };
  },
};
