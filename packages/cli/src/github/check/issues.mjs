/**
 * github/check/issues.mjs — Busca issues por termo (read-only)
 *
 * Comando:
 *   prismanage github check issues --search "<termo>" [--milestone <n|título>] [--state open|closed|all]
 *   prismanage github check issues "<termo>"        (positional[0] = --search)
 *
 * Motivação (falha check-issues-search-ausente): read-command determinístico
 * para descobrir/deduplicar issues ANTES de criar, sem cair em `gh issue list`
 * cru. É o read-command que o guard de dedup de make issue reusa.
 * Read-only — não modifica nada.
 */

import { requireToken } from '../lib/github.mjs';
import { searchIssues, VALID_STATES } from '../lib/issue-search.mjs';

export default {
  name: 'github-check-issues',
  description: 'Busca issues por termo (título/corpo) — descoberta e dedup antes de criar',
  severity: 'warn',
  when: ['manual'],
  supports_dry_run: false, // read-only

  async run({ args }) {
    const { flags, positional } = args;

    const term = (flags.search != null && flags.search !== true)
      ? String(flags.search)
      : String(positional[0] ?? '');

    if (!term.trim()) {
      return {
        ok: false,
        message: 'Termo de busca obrigatório',
        fix_hint: 'Uso: prismanage github check issues --search "<termo>" [--milestone <n>] [--state open|closed|all]',
      };
    }

    const state = (flags.state != null && flags.state !== true) ? String(flags.state) : 'open';
    if (!VALID_STATES.has(state)) {
      return {
        ok: false,
        message: `--state inválido: "${state}"`,
        fix_hint: 'Valores aceitos: open | closed | all (default: open)',
      };
    }

    const milestone = (flags.milestone != null && flags.milestone !== true) ? flags.milestone : null;

    const auth = requireToken();
    if (!auth.ok) {
      return { ok: false, message: auth.error, fix_hint: 'Execute: gh auth login' };
    }

    let issues;
    try {
      issues = searchIssues({ term, state, milestone });
    } catch (err) {
      return { ok: false, message: `Falha ao buscar issues: ${err.message}`, fix_hint: 'Verifique auth: gh auth status' };
    }

    if (issues.length === 0) {
      const mPart = milestone != null ? ` no milestone ${milestone}` : '';
      return { ok: true, message: `Nenhuma issue ${state}${mPart} para "${term}"`, details: [] };
    }

    const details = issues.map((i) => `#${i.number} [${i.state}] ${i.title} — ${i.url}`);
    return { ok: true, message: `${issues.length} issue(s) ${state} para "${term}"`, details };
  },
};
