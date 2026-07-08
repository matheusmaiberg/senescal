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
  batchGetIssueInfos,
  getNativeBlockedByAsync,
  parseDependsOn,
  topoSort,
  validatePlaybook,
} from '../lib/github.mjs';
import { requireAuth, resolveMilestoneArg } from '../lib/plugin-kit.mjs';
import { issueRef, truncTitle } from '../lib/text.mjs';

/**
 * Constrói o next_command anotado com alvo (#N "título") e milestone.
 * Ramos: sync deps (comando puro, sem anotação) · playbook incompleto ·
 * próxima pronta · aguardando bloqueadores. Pura — testável sem rede.
 * @param {{ needsDepsSync: boolean, milestoneNumber: number, milestoneTitle: string|null, firstBroken: object|null, next: object|null, queue: Array<object>, titleOf: (n:number) => string|null }} args
 * @returns {string|null}
 */
export function buildQueueNextCommand({ needsDepsSync, milestoneNumber, milestoneTitle, firstBroken, next, queue, titleOf }) {
  const ms = milestoneTitle
    ? `milestone #${milestoneNumber} "${truncTitle(milestoneTitle)}"`
    : `milestone #${milestoneNumber}`;
  if (needsDepsSync) return `prismanage github sync deps --milestone ${milestoneNumber}`;
  if (firstBroken) {
    return `spec-planner (fable) completa a issue ${issueRef(firstBroken.number, firstBroken.title)}: falta ${firstBroken.playbook_missing.join('; ')} — ${ms}`;
  }
  if (next) return `prismanage github check playbook ${next.number} — alvo: ${issueRef(next.number, next.title)} · ${ms}`;
  if (queue.length) {
    const blockers = queue[0].open_blockers.map((d) => issueRef(d, titleOf(d))).join(', ');
    return `aguardar fechamento de ${blockers} — ${ms}`;
  }
  return null;
}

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

    // Pré-popular cache com estado + título das issues do milestone (já conhecidos).
    const infoCache = new Map(all.map((i) => [i.number, { state: i.state, title: i.title }]));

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
        if (!infoCache.has(n)) unknownNumbers.add(n);
      }
    }

    // Batch: 1 query aliased para todos os bloqueadores desconhecidos (estado + título).
    if (unknownNumbers.size > 0) {
      const batchResult = batchGetIssueInfos([...unknownNumbers]);
      for (const [n, info] of batchResult) infoCache.set(n, info);
    }

    const stateOf = (n) => infoCache.get(n)?.state ?? 'unknown';
    const titleOf = (n) => infoCache.get(n)?.title ?? null;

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
    const nextCommand = buildQueueNextCommand({ needsDepsSync, milestoneNumber, milestoneTitle, firstBroken, next, queue, titleOf });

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
        ? `Fila: ${queue.length} issue(s) · próxima: ${issueRef(next.number, next.title)}`
        : `Fila: ${queue.length} issue(s) · nenhuma pronta (bloqueio ou playbook incompleto)`,
      milestone_number: milestoneNumber,
      milestone_title: milestoneTitle,
      queue: queue.map(({ body, ...rest }) => rest), // sem body no resumo
      next: next ? { number: next.number, title: next.title, milestone: { number: milestoneNumber, title: milestoneTitle } } : null,
      next_command: nextCommand,
      details,
    };
  },
};
