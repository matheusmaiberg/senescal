/**
 * github/sync/board.mjs — Backfill determinístico do GitHub Projects board
 *
 * Comando: prismanage github sync board [--milestone <n>] [--dry-run]
 *
 * Para TODAS as issues do milestone (abertas e fechadas), garante que cada
 * uma está no board e que o status é coerente com o estado atual:
 *
 *   fechada                          → done
 *   label pipeline:implementing
 *     | pipeline:fix-1 | fix-2       → in_progress
 *   label pipeline:review            → review
 *   demais (spec, ready, escalated,
 *     sem label)                     → todo
 *
 * Idempotente: item já no board = só move status se a option existir.
 * Todos os efeitos de board são best-effort: erros individuais são logados,
 * mas não interrompem o backfill das demais issues.
 */

import {
  listMilestoneIssues,
  findProjectItemForIssue,
  addItemToProject,
  moveToStatus,
} from '../lib/github.mjs';
import { ghCli } from '../lib/sh.mjs';
import { STATUS_OPTIONS, REPO_OWNER, PROJECT_NUMBER } from '../lib/config.mjs';
import { requireAuth, resolveMilestoneArg } from '../lib/plugin-kit.mjs';

// Mapa de label pipeline:* → chave de STATUS_OPTIONS
const PIPELINE_TO_BOARD = {
  implementing: 'in_progress',
  'fix-1':      'in_progress',
  'fix-2':      'in_progress',
  review:       'review',
  spec:         'todo',
  ready:        'todo',
  escalated:    'todo',
};

/**
 * Dado o estado de uma issue, retorna a chave de STATUS_OPTIONS alvo.
 * @param {{ state: string, pipelineState: string|null }} issue
 * @returns {'todo'|'in_progress'|'review'|'done'}
 */
function targetStatusKey(issue) {
  if (issue.state === 'closed') return 'done';
  if (issue.pipelineState && PIPELINE_TO_BOARD[issue.pipelineState]) {
    return PIPELINE_TO_BOARD[issue.pipelineState];
  }
  return 'todo';
}

export default {
  name: 'github-sync-board',
  description: 'Backfill determinístico do GitHub Projects board para um milestone',
  when: ['manual'],
  supports_dry_run: true,
  usage: [
    'prismanage github sync board                      # usa milestone ativo',
    'prismanage github sync board --milestone 2        # milestone específico',
    'prismanage github sync board --milestone 2 --dry-run',
  ],

  async run(ctx) {
    const { log, args } = ctx;
    const { dryRun } = args;

    const auth = requireAuth();
    if (auth.fail) return auth.fail;

    const ms = resolveMilestoneArg(args);
    if (ms.fail) return ms.fail;
    const milestoneNumber = ms.number;

    log.info(`Buscando issues do milestone #${milestoneNumber}...`);
    let issues;
    try {
      issues = listMilestoneIssues(milestoneNumber, { state: 'all' });
    } catch (err) {
      return { ok: false, message: `Falha ao listar issues: ${err.message}` };
    }

    if (issues.length === 0) {
      return {
        ok: true,
        message: `Nenhuma issue no milestone #${milestoneNumber}`,
        details: [],
      };
    }

    log.info(`${issues.length} issue(s) encontrada(s) — iniciando backfill...`);

    const details = [];

    for (const issue of issues) {
      const statusKey = targetStatusKey(issue);
      const optionId  = STATUS_OPTIONS[statusKey] ?? null;

      if (dryRun) {
        details.push(`#${issue.number} → ${statusKey}${optionId ? '' : ' (option não configurada)'}`);
        continue;
      }

      // Garantir que a issue está no board
      let itemId = null;
      try {
        const found = findProjectItemForIssue(issue.number);
        itemId = found.itemId;
      } catch {
        // Issue não está no board — adiciona
        try {
          const nodeId = JSON.parse(
            ghCli(['issue', 'view', String(issue.number), '--json', 'id'], { cwd: ctx.paths.root }),
          ).id;
          const addResult = await addItemToProject(nodeId);
          itemId = addResult.data?.itemId ?? null;
        } catch (err) {
          details.push(`#${issue.number} AVISO add: ${err.message}`);
          continue;
        }
      }

      if (!itemId) {
        details.push(`#${issue.number} AVISO: itemId nulo após add`);
        continue;
      }

      // Mover para o status alvo (se a option existir)
      if (optionId) {
        try {
          await moveToStatus(itemId, optionId);
          details.push(`#${issue.number} → ${statusKey}`);
        } catch (err) {
          details.push(`#${issue.number} AVISO move: ${err.message}`);
        }
      } else {
        details.push(`#${issue.number} no board (status "${statusKey}" não configurado em STATUS_OPTIONS)`);
      }
    }

    // Tenta derivar URL do project para next_command
    let projectUrl = null;
    try {
      if (REPO_OWNER && PROJECT_NUMBER) {
        projectUrl = `https://github.com/orgs/${REPO_OWNER}/projects/${PROJECT_NUMBER}`;
      }
    } catch { /* best-effort */ }

    const verb = dryRun ? 'dry-run' : 'sincronizadas';
    return {
      ok: true,
      message: `Board: ${issues.length} issue(s) ${verb} no milestone #${milestoneNumber}`,
      details,
      next_command: projectUrl ? `acompanhe: ${projectUrl}` : null,
    };
  },
};
