/**
 * github/sync/journal.mjs — Entrada avulsa no diário de implementação da issue
 *
 * Comando: prismanage github sync journal <#issue> --stage <estado> --text "<texto>"
 *            [--actor <papel>] [--to-decisions <feature>]
 *
 * Flags obrigatórias:
 *   --stage <s>       Estado associado à entrada (ex.: implementing, review)
 *   --text "<...>"    Texto da nota
 *
 * Flags opcionais:
 *   --actor <papel>   Papel do ator (ex.: implementor, orquestrador). Default: "orquestrador".
 *                     Lança erro fail-loud se o papel for desconhecido.
 *   --to-decisions <feature>  Espelha a entrada em docs/especificacoes/<feature>/decisions.md
 *                             no projeto do usuário (cwd). Falha suave se não existir.
 */

import fsSync from 'node:fs';
import nodePath from 'node:path';
import { requireAuth, requireIssueArg, fail, succeed } from '../lib/plugin-kit.mjs';
import { appendJournalEntry, renderActor } from '../lib/github.mjs';

export default {
  name: 'github-sync-journal',
  description: 'Acrescenta entrada ao diário de implementação da issue (comentário fixo)',
  when: ['manual'],
  supports_dry_run: true,
  usage: [
    'prismanage github sync journal 15 --stage implementing --text "decisão de design"',
    'prismanage github sync journal 15 --stage review --text "gates verdes" --to-decisions minha-feature',
  ],

  async run(ctx) {
    const { log, args, paths } = ctx;

    const auth = requireAuth();
    if (auth.fail) return auth.fail;

    const res = requireIssueArg(args, 'sync journal');
    if (res.fail) return res.fail;
    const { issue } = res;

    const stage = args.flags.stage ?? args.flags.s;
    const text  = args.flags.text  ?? args.flags.t;

    if (!stage) {
      return fail(
        'Flag obrigatória: --stage',
        'Uso: prismanage github sync journal <#issue> --stage <estado> --text "<texto>"',
      );
    }
    if (!text) {
      return fail(
        'Flag obrigatória: --text',
        'Uso: prismanage github sync journal <#issue> --stage <estado> --text "<texto>"',
      );
    }

    // ─── Ator opcional (fail-loud se papel inválido) ──────────────────────────
    const actorRole = args.flags.actor ?? 'orquestrador';
    let actorLabel;
    try {
      actorLabel = renderActor(actorRole);
    } catch (err) {
      return fail(err.message, 'Use um papel válido: spec-planner, implementor, pr-reviewer, orquestrador, humano');
    }

    const iso = new Date().toISOString();
    const date = iso.slice(0, 10);
    const time = iso.slice(11, 16);
    const feature = args.flags['to-decisions'] ?? null;

    if (args.dryRun) {
      const lines = [
        `dry-run: diário #${issue.number} [${date} · ${stage} · ${actorLabel}]`,
        `  "${text}"`,
      ];
      if (feature) {
        lines.push(`  → docs/especificacoes/${feature}/decisions.md`);
      }
      return succeed(lines[0], { result: 'dry-run', details: lines });
    }

    log.info(`Atualizando diário da issue #${issue.number} [${date} · ${stage} · ${actorLabel}]...`);

    let journalResult;
    try {
      journalResult = appendJournalEntry(issue.number, { date, time, stage, text, actor: actorLabel });
    } catch (err) {
      return fail(
        `Falha ao atualizar diário da issue #${issue.number}: ${err.message}`,
        'Verifique sua autenticação (gh auth status) e o número da issue.',
      );
    }

    const details = [];

    if (journalResult.result === 'skipped') {
      details.push(`Entrada idêntica já existe — nenhuma alteração (idempotência).`);
    } else {
      details.push(`Comentário ${journalResult.result === 'created' ? 'criado' : 'atualizado'}: ${journalResult.url ?? `#${journalResult.commentId}`}`);
    }

    // ─── Espelhar em decisions.md (falha suave) ───────────────────────────────
    const warns = [];
    if (feature) {
      const decisionsPath = nodePath.join(paths.root, 'docs', 'especificacoes', feature, 'decisions.md');
      if (!fsSync.existsSync(decisionsPath)) {
        warns.push(`decisions.md não encontrado: ${decisionsPath} — espelhamento ignorado`);
        log.warn(`decisions.md não encontrado: ${decisionsPath}`);
      } else {
        try {
          const entryText = `\n### ${date} · ${stage}\n${text}\n`;
          fsSync.appendFileSync(decisionsPath, entryText, 'utf-8');
          details.push(`Espelhado em: docs/especificacoes/${feature}/decisions.md`);
        } catch (err) {
          warns.push(`Falha ao escrever decisions.md: ${err.message}`);
          log.warn(`Falha ao escrever decisions.md: ${err.message}`);
        }
      }
    }

    const message = journalResult.result === 'skipped'
      ? `#${issue.number}: diário sem alteração (entrada idêntica)`
      : `#${issue.number}: diário ${journalResult.result === 'created' ? 'criado' : 'atualizado'} [${date} · ${stage}]`;

    return succeed(message, {
      issue_number: issue.number,
      result: journalResult.result,
      comment_id: journalResult.commentId,
      details: [...details, ...warns],
    });
  },
};
