/**
 * github/sync/close.mjs — Fecha uma issue com motivo, sem gh cru
 *
 * Comando: prismanage github sync close <#issue> --reason <not-planned|completed> [--comment "<texto>"]
 *
 * Fecha a issue via `gh issue close --reason` e limpa qualquer label
 * `pipeline:*` órfã remanescente (estado terminal = state CLOSED da própria
 * issue — D-04). Com --comment, registra a justificativa no diário da issue
 * (mesmo formato de `sync journal`) ANTES de fechar, para preservar o motivo
 * de forma estruturada em vez de um comentário solto.
 *
 * (falha no-close-issue-command, app-layer/f2 — antes disso o único caminho
 * era `gh issue close` cru, sem equivalente prismanage.)
 */

import { requireAuth, requireIssueArg, requireOpenIssue, fail, succeed } from '../lib/plugin-kit.mjs';
import { appendJournalEntry, renderActor, clearPipelineState } from '../lib/github.mjs';
import { ghCli } from '../lib/sh.mjs';

/** Motivos aceitos pelo `gh issue close --reason` (flag do prismanage → valor do gh). */
export const REASON_MAP = { 'not-planned': 'not planned', completed: 'completed' };

/**
 * Valida `--reason`. Puro (sem rede).
 * @param {unknown} reason
 * @returns {{ ok: true, ghReason: string } | { ok: false, message: string, fix_hint: string }}
 */
export function validateReason(reason) {
  if (typeof reason === 'string' && Object.hasOwn(REASON_MAP, reason)) {
    return { ok: true, ghReason: REASON_MAP[reason] };
  }
  return {
    ok: false,
    message: `--reason inválido: ${JSON.stringify(reason ?? null)}`,
    fix_hint: `Use um dos valores: ${Object.keys(REASON_MAP).join(', ')}`,
  };
}

/** Args do `gh issue close`. Puro — testável. */
export function buildCloseArgs(issueNumber, ghReason) {
  return ['issue', 'close', String(issueNumber), '--reason', ghReason];
}

export default {
  name: 'github-sync-close',
  description: 'Fecha uma issue com motivo (not-planned|completed), comenta via diário e limpa pipeline:* — sem gh cru',
  when: ['manual'],
  supports_dry_run: true,
  usage: [
    'prismanage github sync close 63 --reason not-planned --comment "achado redundante, sem PR"',
    'prismanage github sync close 238 --reason completed',
  ],

  async run(ctx) {
    const { log, args } = ctx;

    const auth = requireAuth();
    if (auth.fail) return auth.fail;

    const res = requireIssueArg(args, 'sync close', { withBody: true });
    if (res.fail) return res.fail;
    const { issue, meta } = res;

    const openGate = requireOpenIssue(meta, 'sync close');
    if (openGate.fail) return openGate.fail;

    const reasonCheck = validateReason(args.flags.reason);
    if (!reasonCheck.ok) return fail(reasonCheck.message, reasonCheck.fix_hint);
    const { ghReason } = reasonCheck;

    if (args.flags.comment === true) {
      return fail(
        '--comment sem texto',
        'Passe o texto do comentário (--comment "...") ou omita a flag para fechar sem comentar',
      );
    }
    const comment = typeof args.flags.comment === 'string' ? args.flags.comment : null;

    const actorRole = args.flags.actor ?? 'orquestrador';
    let actorLabel;
    try {
      actorLabel = renderActor(actorRole);
    } catch (err) {
      return fail(err.message, 'Use um papel válido: spec-planner, implementor, pr-reviewer, orquestrador, humano');
    }

    if (args.dryRun) {
      return succeed(`dry-run: fecharia #${issue.number} (${ghReason})`, {
        result: 'dry-run',
        details: [
          comment ? `Diário: "${comment}" [closed · ${actorLabel}]` : 'Sem comentário adicional',
          buildCloseArgs(issue.number, ghReason).join(' '),
        ],
      });
    }

    if (comment) {
      const iso = new Date().toISOString();
      try {
        appendJournalEntry(issue.number, {
          date: iso.slice(0, 10),
          time: iso.slice(11, 16),
          stage: 'closed',
          text: comment,
          actor: actorLabel,
        });
      } catch (err) {
        return fail(
          `Falha ao registrar diário antes de fechar #${issue.number}: ${err.message}`,
          'Verifique gh auth status e o número da issue',
        );
      }
    }

    log.info(`Fechando #${issue.number} (${ghReason})...`);
    try {
      ghCli(buildCloseArgs(issue.number, ghReason));
    } catch (err) {
      return fail(`Falha ao fechar #${issue.number}: ${err.message}`, 'Verifique gh auth status');
    }

    let pipelineNote = 'sem label pipeline:* prévia';
    try {
      const { removed } = clearPipelineState(issue.number);
      if (removed.length) pipelineNote = `label(s) pipeline:* removida(s): ${removed.join(', ')}`;
    } catch (err) {
      log.warn(`Falha ao limpar pipeline:* de #${issue.number}: ${err.message}`);
      pipelineNote = `limpeza de pipeline:* falhou: ${err.message}`;
    }

    return succeed(`#${issue.number} fechada (${ghReason})`, {
      issue_number: issue.number,
      reason: ghReason,
      details: [pipelineNote],
    });
  },
};
