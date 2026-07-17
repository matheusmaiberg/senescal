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
  extractSection,
  execRESTAsync,
} from '../lib/github.mjs';
import { requireAuth, resolveMilestoneArg } from '../lib/plugin-kit.mjs';
import { issueRef, truncTitle, firstSentence } from '../lib/text.mjs';
import { repoPath } from '../lib/config.mjs';
import { IN_FLIGHT } from '../lib/playbook.mjs';

/**
 * Estado das issues que entram na fila — CLOSED nunca entra (SFF-006).
 * Regressão #95 / PR #113: issue fechada aparecia como executável. Trava o
 * contrato da fila num símbolo (testável) em vez de literal solto.
 */
export const QUEUE_ISSUE_STATE = 'open';

/**
 * Seleciona a próxima issue elegível da fila: pronta, playbook ok e não em
 * andamento por outra sessão. Pura — testável sem rede.
 * @param {Array<{ ready: boolean, playbook_ok: boolean, in_flight: boolean }>} queue
 * @returns {object|null}
 */
export function pickNext(queue) {
  return queue.find((i) => i.ready && i.playbook_ok && !i.in_flight) ?? null;
}

/**
 * Monta o sufixo de status exibido ao lado de cada issue na fila.
 * Pura — testável sem rede.
 * @param {{ in_flight: boolean, pipeline_state: string|null, playbook_ok: boolean, playbook_missing: string[], ready: boolean, open_blockers: number[] }} i
 * @returns {string}
 */
export function buildStatusFlag(i) {
  if (i.in_flight) {
    return ` [EM ANDAMENTO — pipeline:${i.pipeline_state}, outra sessão]`;
  }
  if (i.pipeline_state === 'escalated') {
    return ' [ESCALADA]';
  }
  if (!i.playbook_ok) {
    return ` [playbook incompleto: ${i.playbook_missing.join('; ')}]`;
  }
  if (i.ready) {
    return ' [READY]';
  }
  return ` [bloqueada por ${i.open_blockers.map((d) => `#${d}`).join(',')}]`;
}

/**
 * Constrói o next_command anotado com alvo (#N "título") e milestone.
 * Ramos: sync deps (comando puro, sem anotação) · playbook incompleto ·
 * todas em andamento · próxima pronta · aguardando bloqueadores. Pura — testável sem rede.
 * @param {{ needsDepsSync: boolean, milestoneNumber: number, milestoneTitle: string|null, firstBroken: object|null, next: object|null, queue: Array<object>, titleOf: (n:number) => string|null, allInFlight: boolean }} args
 * @returns {string|null}
 */
export function buildQueueNextCommand({ needsDepsSync, milestoneNumber, milestoneTitle, firstBroken, next, queue, titleOf, allInFlight = false }) {
  const ms = milestoneTitle
    ? `milestone #${milestoneNumber} "${truncTitle(milestoneTitle)}"`
    : `milestone #${milestoneNumber}`;
  if (needsDepsSync) return `prismanage github sync deps --milestone ${milestoneNumber}`;
  if (firstBroken) {
    return `spec-planner (fable) completa a issue ${issueRef(firstBroken.number, firstBroken.title)}: falta ${firstBroken.playbook_missing.join('; ')} — ${ms}`;
  }
  if (next) return `prismanage github check playbook ${next.number} — alvo: ${issueRef(next.number, next.title)} · ${ms}`;
  if (allInFlight) return `todas as issues prontas estão em andamento por outra sessão — ${ms}`;
  if (queue.length) {
    const blockers = queue[0].open_blockers.map((d) => issueRef(d, titleOf(d))).join(', ');
    return `aguardar fechamento de ${blockers} — ${ms}`;
  }
  return null;
}

/**
 * Monta o bloco "Porquê" do rehydrate (issue #32): 1 linha para a próxima
 * READY + até `n` linhas das fechadas mais recentes que estejam in-format
 * (## Objetivo, fallback ## Contexto). Fora do padrão → warn + skip-forward
 * (pula para a próxima in-format); esgotou in-format → completa com título só.
 * Formato de cada linha: `próxima|fechada #N "título" — <1ª frase, ≤120>`.
 * Pura — testável sem rede.
 * @param {{ next: { number:number, title:string, body:string }|null,
 *           closed: Array<{ number:number, title:string, body:string, closedAt:string|null }>,
 *           n?: number }} args
 * @returns {{ lines: string[], warns: string[] }}
 */
export function buildWhyBlock({ next, closed, n = 2 }) {
  const lines = [];
  const warns = [];
  const excerptOf = (body) => {
    const sec = extractSection(body, ['Objetivo', 'Contexto']);
    const ex = sec ? firstSentence(sec.text, 120) : '';
    return ex || null;
  };

  if (next) {
    const ex = excerptOf(next.body);
    if (ex) {
      lines.push(`próxima ${issueRef(next.number, next.title)} — ${ex}`);
    } else {
      lines.push(`próxima ${issueRef(next.number, next.title)} — (sem ## Objetivo/## Contexto)`);
      warns.push(`#${next.number} fora do padrão playbook (sem ## Objetivo/## Contexto)`);
    }
  }

  const sorted = [...(closed ?? [])].sort(
    (a, b) => new Date(b.closedAt ?? 0) - new Date(a.closedAt ?? 0),
  );
  const picked = [];
  const skipped = [];
  for (const c of sorted) {
    if (picked.length >= n) break;
    const ex = excerptOf(c.body);
    if (ex) picked.push({ c, ex });
    else {
      skipped.push(c);
      warns.push(`#${c.number} fora do padrão (sem ## Objetivo/## Contexto) — pulada`);
    }
  }
  // Esgotou as in-format sem atingir n → completa com as puladas, título só.
  for (const c of skipped) {
    if (picked.length >= n) break;
    picked.push({ c, ex: null });
  }
  for (const { c, ex } of picked) {
    lines.push(ex ? `fechada ${issueRef(c.number, c.title)} — ${ex}` : `fechada ${issueRef(c.number, c.title)}`);
  }

  return { lines, warns };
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
    'prismanage github check queue --milestone 5 --why        # + bloco Porquê (próxima + 2 fechadas)',
    'prismanage github check queue --why 3                    # N fechadas customizado (0-5)',
  ],

  async run(ctx) {
    const { log, args } = ctx;

    const auth = requireAuth();
    if (auth.fail) return auth.fail;

    const ms = resolveMilestoneArg(args, { usageHint: 'prismanage github check queue --milestone <n>' });
    if (ms.fail) return ms.fail;
    const milestoneNumber = ms.number;
    const milestoneTitle = ms.title;

    // Bloco "Porquê" (issue #32) — opt-in; `--why` canônica, `--extended-context` alias.
    // Valor numérico muda N (clamp 0..5; default 2).
    const whyFlagRaw = args?.flags?.why ?? args?.flags?.['extended-context'];
    const whyEnabled = whyFlagRaw === true || typeof whyFlagRaw === 'number';
    const whyN = typeof whyFlagRaw === 'number' ? Math.max(0, Math.min(5, whyFlagRaw)) : 2;

    log.info(`Montando fila do milestone #${milestoneNumber}…`);

    const all = listMilestoneIssues(milestoneNumber, { state: QUEUE_ISSUE_STATE });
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
        in_flight: IN_FLIGHT.has(i.pipelineState),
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
    const next = pickNext(queue);

    // Máquina de estados: o CLI recomenda o próximo comando — o agente não decide.
    const needsDepsSync = enriched.some((i) => i.depends_on.some((d) => !i.native_deps.includes(d)));
    const firstBroken = queue.find((i) => !i.playbook_ok);
    const allReadyInFlight = queue.some((i) => i.ready && i.playbook_ok) && queue.every((i) => !i.ready || !i.playbook_ok || i.in_flight);
    const nextCommand = buildQueueNextCommand({ needsDepsSync, milestoneNumber, milestoneTitle, firstBroken, next, queue, titleOf, allInFlight: allReadyInFlight });

    // Bloco "Porquê" (issue #32) — opt-in; 1 REST call extra SÓ com a flag.
    let why = null;
    if (whyEnabled) {
      let closedIssues = [];
      try {
        const raw = await execRESTAsync(
          `${repoPath('issues')}?milestone=${milestoneNumber}&state=closed&per_page=20`,
          { paginate: false },
        );
        closedIssues = (raw ?? [])
          .filter((i) => !i.pull_request)
          .map((i) => ({ number: i.number, title: i.title, body: i.body ?? '', closedAt: i.closed_at ?? null }));
      } catch { /* best-effort — bloco sai só com a próxima */ }
      const nextFull = next ? { number: next.number, title: next.title, body: next.body } : null;
      why = buildWhyBlock({ next: nextFull, closed: closedIssues, n: whyN });
      for (const w of why.warns) log.warn(w);
    }

    const details = queue.map((i) => {
      const deps = i.depends_on.length ? `deps: ${i.depends_on.map((d) => `#${d}`).join(',')}` : 'sem deps';
      const state = i.pipeline_state ? ` {${i.pipeline_state}}` : '';
      const flag = buildStatusFlag(i);
      return `#${i.number} ${i.title} — ${deps}${state}${flag}`;
    });
    if (umbrellas.length) details.push(`guarda-chuva ignoradas: ${umbrellas.map((u) => `#${u.number}`).join(', ')}`);
    if (why && why.lines.length) {
      details.push('Porquê:');
      for (const l of why.lines) details.push(`  ${l}`);
    }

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
      why: why ? { n: whyN, lines: why.lines, warns: why.warns } : null,
    };
  },
};
