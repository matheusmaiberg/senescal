/**
 * github/check/cycle.mjs — Mede o ciclo de uma issue por leitura do diário
 *
 * Comando: prismanage github check cycle <n>
 *
 * Parsing puro sobre dados do GitHub:
 *   - Diário via marker `prismanage:journal`
 *   - Comentários de review via marker `prismanage:review c<N>`
 *
 * Saída plana legível. Sem --json novo. Sem next_command (é leitura).
 */

import { requireAuth, requireIssueArg, fail, succeed } from '../lib/plugin-kit.mjs';
import { listIssueComments, hasJournalMarker } from '../lib/github.mjs';
import {
  parseJournalEntries,
  parseReviewCycles,
  summarizeCycle,
  formatCycleSummary,
} from '../lib/cycle.mjs';

export default {
  name: 'github-check-cycle',
  description: 'Mede o ciclo de uma issue: timeline, durações, reviews e fix cycles',
  severity: 'warn',
  when: ['manual'],
  supports_dry_run: false,
  usage: [
    'prismanage github check cycle 15',
  ],

  async run(ctx) {
    const { log, args } = ctx;

    const auth = requireAuth();
    if (auth.fail) return auth.fail;

    const res = requireIssueArg(args, 'check cycle');
    if (res.fail) return res.fail;
    const { issue } = res;

    log.info(`Analisando ciclo da issue #${issue.number}…`);

    let comments;
    try {
      comments = listIssueComments(issue.number);
    } catch (err) {
      return fail(
        `Falha ao listar comentários da issue #${issue.number}: ${err.message}`,
        'Verifique sua autenticação (gh auth status).',
      );
    }

    // Encontra o comentário-diário (marker prismanage:journal)
    const journalComment = comments.find((c) => hasJournalMarker(c.body));
    const journalBody = journalComment?.body ?? '';

    const entries = parseJournalEntries(journalBody);
    const reviews = parseReviewCycles(comments);
    const summary = summarizeCycle(entries, reviews);
    const lines   = formatCycleSummary(summary, issue.number);

    return succeed(
      `#${issue.number}: ${entries.length} entrada(s) · ${reviews.length} review(s) · ${summary.fixCycles} fix cycle(s)`,
      {
        issue_number: issue.number,
        entries_count: entries.length,
        reviews_count: reviews.length,
        fix_cycles:    summary.fixCycles,
        details:       lines,
      },
    );
  },
};
