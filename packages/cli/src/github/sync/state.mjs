/**
 * github/sync/state.mjs — Estado do pipeline como label exclusiva no GitHub
 *
 * O estado de cada issue no pipeline (implementing, fix-1, review…) vive como
 * label `pipeline:<estado>` no GitHub — não na memória do workflow. Se o
 * workflow morrer, `check queue` mostra onde parou e o pipeline é retomável.
 *
 * Comando: prismanage github sync state <#issue> <estado>
 * Estados: spec | ready | implementing | fix-1 | fix-2 | review | escalated
 * (issue fechada = done implícito — não há label para isso)
 */

import {
  setPipelineState,
  PIPELINE_STATES,
  findProjectItemForIssue,
  addItemToProject,
  moveToStatus,
  appendJournalEntry,
  renderActor,
} from '../lib/github.mjs';
import { ghCli } from '../lib/sh.mjs';
import { STATUS_OPTIONS } from '../lib/config.mjs';
import { requireAuth, requireIssueArg, fail, succeed } from '../lib/plugin-kit.mjs';

// Mapa pipeline-state → board status key
const BOARD_STATUS_MAP = {
  spec:          'todo',
  ready:         'todo',
  escalated:     'todo',
  implementing:  'in_progress',
  'fix-1':       'in_progress',
  'fix-2':       'in_progress',
  review:        'review',
};

const NEXT_BY_STATE = {
  spec: 'spec-planner (fable) completa a issue → prismanage github sync state <n> ready',
  ready: 'prismanage github check playbook <n>',
  implementing: 'Agent(github-implementor, model=sonnet) → prismanage github check gates <n>',
  'fix-1': 'github-implementor corrige os bugs do review → prismanage github check gates <n>',
  'fix-2': 'github-implementor corrige (ÚLTIMO ciclo) → próxima falha escala',
  review: 'Agent(pr-reviewer, model=opus) no diff da branch',
  escalated: 'spec-planner (fable) re-especifica a issue',
};

export default {
  name: 'github-sync-state',
  description: 'Seta o estado do pipeline de uma issue como label exclusiva pipeline:<estado>',
  when: ['manual'],
  supports_dry_run: true,
  usage: [
    `prismanage github sync state 15 implementing   # estados: ${PIPELINE_STATES.join(' | ')}`,
    `prismanage github sync state 15 review --note "gates verdes; desvios: nenhum"`,
  ],

  async run(ctx) {
    const { log, args } = ctx;
    const state = args.positional[1];

    const auth = requireAuth();
    if (auth.fail) return auth.fail;

    if (!state || !PIPELINE_STATES.includes(String(state))) {
      return fail(
        `Estado inválido: "${state ?? ''}"`,
        `Uso: prismanage github sync state <#issue> <${PIPELINE_STATES.join('|')}>`,
      );
    }

    const res = requireIssueArg(args, 'sync state');
    if (res.fail) return res.fail;
    const { issue } = res;

    // ─── Ator: resolver ANTES de qualquer efeito colateral (fail-loud) ───────
    // Um --actor inválido não pode deixar label/board aplicados (review #4 E1).
    const note = args.flags.note ?? null;
    const hasNote = Boolean(note && typeof note === 'string' && note.trim());
    let actorLabel;
    if (hasNote) {
      try {
        actorLabel = renderActor(args.flags.actor ?? 'orquestrador');
      } catch (err) {
        return fail(err.message, 'Use um papel válido: spec-planner, implementor, pr-reviewer, orquestrador, humano');
      }
    }

    if (args.dryRun) {
      return succeed(`dry-run: #${issue.number} → pipeline:${state}`, { result: 'dry-run' });
    }

    log.info(`#${issue.number} → pipeline:${state}`);
    const { previous } = setPipelineState(issue.number, String(state));

    // ─── Board e Diário em paralelo (independentes após setPipelineState) ────
    const boardStatusKey = BOARD_STATUS_MAP[state] ?? null;

    const [boardNote, journalNote] = await Promise.all([
      // ── Board: best-effort mirror ──────────────────────────────────────────
      (async () => {
        try {
          let itemId;
          try {
            const found = findProjectItemForIssue(issue.number);
            itemId = found.itemId;
          } catch {
            // Issue não está no board ainda — adiciona primeiro
            const nodeId = JSON.parse(
              ghCli(['issue', 'view', String(issue.number), '--json', 'id'], { cwd: ctx.paths.root }),
            ).id;
            const addResult = await addItemToProject(nodeId);
            itemId = addResult.data?.itemId ?? null;
          }
          const optionId = boardStatusKey ? STATUS_OPTIONS[boardStatusKey] : null;
          if (itemId && optionId) {
            await moveToStatus(itemId, optionId);
            return `Board: movida para ${boardStatusKey}`;
          }
          return itemId
            ? `Board: status "${boardStatusKey}" não configurado em STATUS_OPTIONS`
            : 'Board: não foi possível obter itemId';
        } catch (err) {
          return `Board: aviso — ${err.message}`;
        }
      })(),
      // ── Diário: --note acrescenta entrada no comentário-diário da issue ───
      // (ator já resolvido e validado antes dos efeitos colaterais)
      (async () => {
        if (!hasNote) return undefined;
        try {
          const iso = new Date().toISOString();
          const date = iso.slice(0, 10);
          const time = iso.slice(11, 16);
          const journalResult = appendJournalEntry(issue.number, { date, time, stage: String(state), text: note.trim(), actor: actorLabel });
          if (journalResult.result === 'skipped') {
            return 'Diário: entrada idêntica ignorada (idempotência)';
          }
          return `Diário: ${journalResult.result === 'created' ? 'criado' : 'atualizado'} (comment #${journalResult.commentId})`;
        } catch (err) {
          return `Diário: aviso — ${err.message}`;
        }
      })(),
    ]);

    return succeed(
      `#${issue.number}: ${previous ?? '(sem estado)'} → pipeline:${state}`,
      {
        issue_number: issue.number,
        state: String(state),
        previous,
        next_command: NEXT_BY_STATE[state]?.replaceAll('<n>', String(issue.number)) ?? null,
        details: [boardNote, ...(journalNote ? [journalNote] : [])],
      },
    );
  },
};
