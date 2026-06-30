/**
 * agent/check/status.mjs — Radar de colisão entre agentes.
 *
 * Comando: prismanage agent check status [<nome>] [--json]
 *
 * Sem nome: cruza os arquivos tocados por cada agente e destaca os que 2+
 * agentes mexeram (risco de conflito no merge). Com nome: lista os arquivos
 * de um agente específico.
 */

import { listAgents, agentFiles, detectOverlaps } from '../lib/worktree.mjs';

export default {
  name: 'agent-check-status',
  description: 'Radar de colisão: arquivos tocados por cada agente e conflitos potenciais entre eles',
  severity: 'warn',
  when: ['manual', 'pre-commit'],

  async run(ctx) {
    const target = ctx.args.positional[0];
    const agents = listAgents(ctx);

    if (agents.length === 0) {
      return { ok: true, message: 'Nenhum agente ativo.', details: [], overlaps: [] };
    }

    // Detalhe de um agente
    if (target) {
      const a = agents.find((x) => x.name === target);
      if (!a) {
        return { ok: false, message: `Agente não encontrado: ${target}`, fix_hint: 'Veja a lista: prismanage agent check list' };
      }
      const files = agentFiles(ctx, a);
      return {
        ok: true,
        message: `Agente "${a.name}" tocou ${files.length} arquivo(s)`,
        details: files.length ? files : ['(nenhuma mudança ainda)'],
        agent: a.name,
        files,
      };
    }

    // Radar geral
    const withFiles = agents.map((a) => ({ name: a.name, files: agentFiles(ctx, a) }));
    const overlaps = detectOverlaps(ctx, agents);

    const details = withFiles.map((a) => `${a.name}: ${a.files.length} arquivo(s)`);
    if (overlaps.length) {
      details.push('');
      details.push(`⚠ ${overlaps.length} arquivo(s) tocado(s) por 2+ agentes (risco de conflito no merge):`);
      for (const o of overlaps) details.push(`  ${o.file}  ←  ${o.agents.join(', ')}`);
    } else {
      details.push('Sem colisões entre agentes. 👍');
    }

    return {
      ok: true,
      message: overlaps.length
        ? `${overlaps.length} colisão(ões) potencial(is) entre ${agents.length} agentes`
        : `Sem colisões entre ${agents.length} agente(s)`,
      details,
      overlaps,
      files_by_agent: Object.fromEntries(withFiles.map((a) => [a.name, a.files])),
    };
  },
};
