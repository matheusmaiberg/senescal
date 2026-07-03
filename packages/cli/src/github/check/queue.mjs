/**
 * github/check/queue.mjs — Fila determinística de execução de um milestone
 *
 * Substitui o "agente de discovery": a ordem de implementação é calculada por
 * código, não decidida por IA. Mesmo estado do GitHub → mesma fila.
 *
 * Comando: prismanage github check queue [--milestone <n>]
 *
 * Regras:
 *   - issues guarda-chuva (com sub-issues) são excluídas da fila
 *   - dependências = nativas do GitHub (blocked_by) ∪ texto "Depende de: #N"
 *   - ordem: topological sort (empate → menor número)
 *   - ready = todos os bloqueadores fechados
 */

import {
  listMilestoneIssues,
  batchGetIssueStates,
  getNativeBlockedByAsync,
  parseDependsOn,
  topoSort,
  validatePlaybook,
} from '../lib/github.mjs';
import { requireAuth, resolveMilestoneArg } from '../lib/plugin-kit.mjs';

export default {
  name: 'github-check-queue',
  description: 'Fila determinística de issues do milestone (ordem por dependências nativas + "Depende de: #N")',
  severity: 'warn',
  when: ['manual'],
  supports_dry_run: false,
  usage: [
    'prismanage github check queue                  # milestone ativo',
    'prismanage github check queue --milestone 2    # milestone específico',
  ],

  async run(ctx) {
    const { log, args } = ctx;

    const auth = requireAuth();
    if (auth.fail) return auth.fail;

    const ms = resolveMilestoneArg(args, { usageHint: 'prismanage github check queue --milestone <n>' });
    if (ms.fail) return ms.fail;
    const milestoneNumber = ms.number;
    const milestoneTitle = ms.title;

    log.info(`Montando fila do milestone #${milestoneNumber}…`);

    const all = listMilestoneIssues(milestoneNumber, { state: 'open' });
    const workItems = all.filter((i) => !i.isUmbrella);
    const umbrellas = all.filter((i) => i.isUmbrella);

    if (workItems.length === 0) {
      return {
        ok: true,
        message: `Milestone #${milestoneNumber}: fila vazia (0 issues de trabalho abertas)`,
        milestone_number: milestoneNumber,
        milestone_title: milestoneTitle,
        queue: [],
        details: umbrellas.length ? [`guarda-chuva ignoradas: ${umbrellas.map((u) => `#${u.number}`).join(', ')}`] : [],
      };
    }

    // Pré-popular cache com os estados das issues do milestone (já conhecidos).
    const stateCache = new Map(all.map((i) => [i.number, i.state]));

    // Paraleliza os lookups de dependências nativas (N spawns seriais → 1 round-trip via fetch).
    const nativeDepsResults = await Promise.all(
      workItems.map((i) => getNativeBlockedByAsync(i.number).catch(() => [])),
    );

    // Coletar todos os números de bloqueadores fora do milestone para batch fetch.
    const unknownNumbers = new Set();
    for (let idx = 0; idx < workItems.length; idx++) {
      const native = nativeDepsResults[idx];
      const textDeps = parseDependsOn(workItems[idx].body);
      const allDeps = [...new Set([...native.map((d) => d.number), ...textDeps])];
      for (const n of allDeps) {
        if (!stateCache.has(n)) unknownNumbers.add(n);
      }
    }

    // Batch: 1 query aliased para todos os bloqueadores desconhecidos.
    if (unknownNumbers.size > 0) {
      const batchResult = batchGetIssueStates([...unknownNumbers]);
      for (const [n, state] of batchResult) stateCache.set(n, state);
    }

    const stateOf = (n) => stateCache.get(n) ?? 'unknown';

    const enriched = workItems.map((i, idx) => {
      const native = nativeDepsResults[idx];
      const textDeps = parseDependsOn(i.body);
      const dependsOn = [...new Set([...native.map((d) => d.number), ...textDeps])].sort((a, b) => a - b);
      const openBlockers = dependsOn.filter((d) => stateOf(d) === 'open');
      const playbook = validatePlaybook(i.body);
      return {
        number: i.number,
        title: i.title,
        body: i.body,
        pipeline_state: i.pipelineState,
        depends_on: dependsOn,
        native_deps: native.map((d) => d.number),
        open_blockers: openBlockers,
        ready: openBlockers.length === 0,
        playbook_ok: playbook.ok,
        playbook_missing: playbook.missing,
      };
    });

    const { order, cycle } = topoSort(enriched.map((i) => ({ number: i.number, dependsOn: i.depends_on })));
    if (cycle.length > 0) {
      return {
        ok: false,
        message: `Dependência circular entre: ${cycle.map((n) => `#${n}`).join(', ')}`,
        fix_hint: 'Corrija as linhas "Depende de:" / dependências nativas das issues envolvidas',
      };
    }

    const byNumber = new Map(enriched.map((i) => [i.number, i]));
    const queue = order.map((n) => byNumber.get(n));
    const next = queue.find((i) => i.ready && i.playbook_ok) ?? null;

    // Máquina de estados: o CLI recomenda o próximo comando — o agente não decide.
    const needsDepsSync = enriched.some((i) => i.depends_on.some((d) => !i.native_deps.includes(d)));
    const firstBroken = queue.find((i) => !i.playbook_ok);
    const nextCommand = needsDepsSync
      ? `prismanage github sync deps --milestone ${milestoneNumber}`
      : firstBroken
        ? `spec-planner (fable) completa a issue #${firstBroken.number}: falta ${firstBroken.playbook_missing.join('; ')}`
        : next
          ? `prismanage github check playbook ${next.number}`
          : queue.length
            ? `aguardar fechamento de ${queue[0].open_blockers.map((d) => `#${d}`).join(', ')}`
            : null;

    const details = queue.map((i) => {
      const deps = i.depends_on.length ? `deps: ${i.depends_on.map((d) => `#${d}`).join(',')}` : 'sem deps';
      const state = i.pipeline_state ? ` {${i.pipeline_state}}` : '';
      const flag = !i.playbook_ok ? ` [playbook incompleto: ${i.playbook_missing.join('; ')}]`
                 : i.ready ? ' [READY]' : ` [bloqueada por ${i.open_blockers.map((d) => `#${d}`).join(',')}]`;
      return `#${i.number} ${i.title} — ${deps}${state}${flag}`;
    });
    if (umbrellas.length) details.push(`guarda-chuva ignoradas: ${umbrellas.map((u) => `#${u.number}`).join(', ')}`);

    return {
      ok: true,
      message: next
        ? `Fila: ${queue.length} issue(s) · próxima: #${next.number}`
        : `Fila: ${queue.length} issue(s) · nenhuma pronta (bloqueio ou playbook incompleto)`,
      milestone_number: milestoneNumber,
      milestone_title: milestoneTitle,
      queue: queue.map(({ body, ...rest }) => rest), // sem body no resumo
      next: next ? { number: next.number, title: next.title } : null,
      next_command: nextCommand,
      details,
    };
  },
};
