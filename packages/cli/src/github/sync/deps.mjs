/**
 * github/sync/deps.mjs — Sincroniza "Depende de: #N" (texto) → dependências NATIVAS do GitHub
 *
 * Torna a dependência um objeto do GitHub (blocked_by) em vez de convenção
 * textual: o board mostra o bloqueio, e `check queue` passa a ler da API.
 * Idempotente: só adiciona o que falta.
 *
 * Comando: prismanage github sync deps --milestone <n>
 *          prismanage github sync deps <#issue>
 */

import {
  requireToken,
  resolveIssueRef,
  listMilestoneIssues,
  getIssueState,
  getNativeBlockedBy,
  addNativeBlockedBy,
  parseDependsOn,
  findIssueWithMetadata,
} from '../lib/github.mjs';
import { getActiveMilestone } from '../lib/milestones.mjs';

export default {
  name: 'github-sync-deps',
  description: 'Cria dependências nativas do GitHub (blocked_by) a partir das linhas "Depende de: #N" das issues',
  when: ['manual'],
  supports_dry_run: true,
  usage: [
    'prismanage github sync deps --milestone 2      # todas as issues do milestone',
    'prismanage github sync deps 16                 # uma issue',
    'prismanage github sync deps --milestone 2 --dry-run',
  ],

  async run(ctx) {
    const { log, args } = ctx;
    const { dryRun } = args;

    const auth = requireToken();
    if (!auth.ok) {
      return { ok: false, message: auth.error, fix_hint: 'Execute: gh auth login' };
    }

    // Alvos: issue única (positional) ou milestone inteiro
    let targets = [];
    let milestoneNumber = null;

    if (args.positional[0]) {
      let issue;
      try {
        issue = resolveIssueRef(args.positional[0]);
      } catch (err) {
        return { ok: false, message: err.message };
      }
      const body = findIssueWithMetadata(issue.number).body ?? '';
      targets = [{ number: issue.number, title: issue.title, body }];
    } else {
      milestoneNumber = args.flags.milestone;
      if (milestoneNumber == null || milestoneNumber === true) {
        const active = getActiveMilestone();
        if (!active) {
          return { ok: false, message: 'Informe <#issue> ou --milestone <n>', fix_hint: 'Uso: prismanage github sync deps --milestone 2' };
        }
        milestoneNumber = active.number;
      }
      milestoneNumber = Number(milestoneNumber);
      log.info(`Lendo issues do milestone #${milestoneNumber}…`);
      targets = listMilestoneIssues(milestoneNumber, { state: 'all' });
    }

    const planned = [];
    const details = [];

    for (const t of targets) {
      const textDeps = parseDependsOn(t.body);
      if (textDeps.length === 0) continue;

      const existing = new Set(getNativeBlockedBy(t.number).map((d) => d.number));
      const missing = textDeps.filter((d) => !existing.has(d));

      if (missing.length === 0) {
        details.push(`#${t.number}: deps nativas já em dia (${textDeps.map((d) => `#${d}`).join(', ')})`);
        continue;
      }
      planned.push({ issue: t.number, add: missing });
      details.push(`#${t.number}: adicionar blocked_by → ${missing.map((d) => `#${d}`).join(', ')}`);
    }

    if (planned.length === 0) {
      return {
        ok: true,
        message: 'Nada a sincronizar — dependências nativas já refletem o texto',
        details,
        next_command: milestoneNumber != null ? `prismanage github check queue --milestone ${milestoneNumber}` : null,
      };
    }

    if (dryRun) {
      return {
        ok: true,
        result: 'dry-run',
        message: `dry-run: ${planned.length} issue(s) receberiam dependências nativas`,
        details,
      };
    }

    let added = 0;
    for (const p of planned) {
      for (const dep of p.add) {
        const blocking = getIssueState(dep); // precisa do id de banco
        log.info(`#${p.issue} blocked_by #${dep}…`);
        try {
          addNativeBlockedBy(p.issue, blocking.id);
          added++;
        } catch (err) {
          details.push(`FALHA #${p.issue} ← #${dep}: ${err.message.split('\n')[0]}`);
        }
      }
    }

    return {
      ok: true,
      message: `${added} dependência(s) nativa(s) criadas em ${planned.length} issue(s)`,
      details,
      next_command: milestoneNumber != null ? `prismanage github check queue --milestone ${milestoneNumber}` : null,
    };
  },
};
