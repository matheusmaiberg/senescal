/**
 * agent/check/status.mjs — Radar de colisão entre agentes.
 *
 * Comando: prismanage agent check status [<nome>] [--json]
 *
 * Sem nome: cruza os arquivos tocados por cada agente e destaca os que 2+
 * agentes mexeram (risco de conflito no merge). Com nome: lista os arquivos
 * de um agente específico.
 */

import { listSessions, agentFiles, detectOverlaps, mainDirAttachment } from '../lib/worktree.mjs';

/**
 * Formata o aviso de dir principal attached (advisory) — null quando detached
 * ou desconhecido (sem ruído no caso normal do modelo master-fixo).
 * @param {{ known: boolean, attached: boolean, branch: string|null, holdsIntegration: boolean }} m
 * @returns {string|null}
 */
function mainDirAdvisory(m) {
  if (!m.known || !m.attached) return null;
  if (m.holdsIntegration) {
    return `⚠ dir principal: ATTACHED em ${m.branch} (segura a branch de integração — merges de agente vão dar 'pending'). Rode: prismanage agent sync detach`;
  }
  return `⚠ dir principal: attached em ${m.branch} (modelo master-fixo espera detached no topo da integração). Rode: prismanage agent sync detach`;
}

/**
 * Resolve um alvo (arg posicional) contra a lista de sessões, aceitando:
 *   - id qualificado: `agent/<n>` | `claude/<n>` → match exato, sem ambiguidade;
 *   - name simples: `<n>` → match por nome; se 2+ sources compartilham o nome,
 *     é AMBÍGUO (retorna candidates para o caller decidir).
 * @returns {{ session?: object, ambiguous?: object[] }}
 */
function resolveTarget(sessions, target) {
  const byId = sessions.find((s) => s.id === target);
  if (byId) return { session: byId };
  const byName = sessions.filter((s) => s.name === target);
  if (byName.length === 1) return { session: byName[0] };
  if (byName.length > 1) return { ambiguous: byName };
  return {};
}

export default {
  name: 'agent-check-status',
  description: 'Radar de colisão: arquivos tocados por cada agente e conflitos potenciais entre eles',
  severity: 'warn',
  when: ['manual', 'pre-commit'],

  async run(ctx) {
    const target = ctx.args.positional[0];
    const agents = listSessions(ctx);

    const mainDir = mainDirAttachment(ctx);
    const mainDirLine = mainDirAdvisory(mainDir);

    if (agents.length === 0) {
      return {
        ok: true,
        message: 'Nenhum agente ativo.',
        details: mainDirLine ? [mainDirLine] : [],
        overlaps: [],
        main_dir: mainDir,
      };
    }

    // Detalhe de uma sessão (resolvida por name ou id qualificado)
    if (target) {
      const { session: a, ambiguous } = resolveTarget(agents, target);
      if (ambiguous) {
        const ids = ambiguous.map((s) => s.id).sort();
        return {
          ok: false,
          message: `Nome ambíguo: "${target}" existe em ${ambiguous.length} sessões`,
          fix_hint: `Desambigue pelo id qualificado: ${ids.join(' ou ')}`,
        };
      }
      if (!a) {
        return { ok: false, message: `Sessão não encontrada: ${target}`, fix_hint: 'Veja a lista: prismanage agent check list' };
      }
      const files = agentFiles(ctx, a);
      return {
        ok: true,
        message: `Sessão "${a.name}" (${a.id}) tocou ${files.length} arquivo(s)`,
        details: files.length ? files : ['(nenhuma mudança ainda)'],
        agent: a.name,
        id: a.id,
        files,
      };
    }

    // Radar geral — chaveado por id (source-safe), rótulo = name.
    const withFiles = agents.map((a) => ({ name: a.name, id: a.id, files: agentFiles(ctx, a) }));
    const overlaps = detectOverlaps(ctx, agents);

    const details = withFiles.map((a) => `${a.name}: ${a.files.length} arquivo(s)`);
    if (mainDirLine) details.unshift(mainDirLine);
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
      files_by_agent: Object.fromEntries(withFiles.map((a) => [a.id, a.files])),
      main_dir: mainDir,
    };
  },
};
