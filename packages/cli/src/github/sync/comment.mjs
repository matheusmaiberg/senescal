/**
 * github/sync/comment.mjs — Comentário assinado genérico, idempotente por marker opcional
 *
 * Comando: prismanage github sync comment <#issue>
 *            --role <role>
 *            --body-file <caminho>
 *            [--title <texto>]
 *            [--marker <string>]
 *            [--append]
 *            [--dry-run]
 *
 * Generaliza a mesma lógica de sync/review.mjs (header assinado + idempotência
 * por marker HTML) para QUALQUER tipo de update — não restrito a review. Usado
 * pelo orquestrador (ou qualquer papel) para postar status na issue assinado
 * como a persona configurada, sem forçar o formato "## 🔍 Review cN — ...".
 *
 * Sem --marker: sempre POSTA um comentário novo (sem idempotência — cada
 * chamada cria um comentário distinto, útil pra updates pontuais).
 * Com --marker: idempotente — se um comentário com esse marker já existe,
 * faz PATCH (substitui, ou --append concatena) em vez de duplicar.
 */

import fsSync from 'node:fs';
import { requireAuth, requireIssueArg, fail, succeed } from '../lib/plugin-kit.mjs';
import {
  listIssueComments,
  createIssueComment,
  patchIssueComment,
  checkJournalBodyLength,
  resolveCommentIdentity,
} from '../lib/github.mjs';

/**
 * Monta o header do comentário: "## <título> — <assinatura>" com título, ou
 * "**<assinatura>**" sem título (assinatura em negrito, sem virar um heading).
 * Exportada para teste direto (mesmo padrão de sync/review.mjs).
 * @param {string} signature
 * @param {string|null} title
 * @returns {string}
 */
export function commentHeader(signature, title) {
  return title ? `## ${title} — ${signature}` : `**${signature}**`;
}

export default {
  name: 'github-sync-comment',
  description: 'Posta (ou atualiza, se --marker) um comentário assinado como um papel/persona — genérico, não restrito a review',
  when: ['manual'],
  supports_dry_run: true,
  usage: [
    'prismanage github sync comment 42 --role orquestrador --body-file status.md',
    'prismanage github sync comment 42 --role orquestrador --body-file status.md --title "Status" --marker "prismanage:status" --append',
  ],

  async run(ctx) {
    const { log, args } = ctx;

    const auth = requireAuth();
    if (auth.fail) return auth.fail;

    const res = requireIssueArg(args, 'sync comment');
    if (res.fail) return res.fail;
    const { issue } = res;

    const role = args.flags.role;
    if (!role) {
      return fail(
        'Flag obrigatória: --role',
        'Uso: prismanage github sync comment <#issue> --role <role> --body-file <arquivo>',
      );
    }
    const bodyFile = args.flags['body-file'];
    if (!bodyFile) {
      return fail('Flag obrigatória: --body-file', 'Exemplo: --body-file status.md');
    }
    const title = args.flags.title ?? null;
    const markerRaw = args.flags.marker;
    const marker = markerRaw ? `<!-- ${markerRaw} -->` : null;
    const appendMode = args.flags.append === true;

    if (appendMode && !marker) {
      return fail(
        '--append requer --marker (idempotência precisa de um marcador pra achar o comentário existente)',
        'Exemplo: --marker "prismanage:status" --append',
      );
    }

    let bodyText;
    try {
      bodyText = fsSync.readFileSync(bodyFile, 'utf-8');
    } catch (err) {
      return fail(
        `Não foi possível ler --body-file "${bodyFile}": ${err.message}`,
        'Verifique se o caminho está correto e o arquivo existe.',
      );
    }

    let signature, shOpts;
    try {
      ({ signature, shOpts } = resolveCommentIdentity(role));
    } catch (err) {
      return fail(err.message, `Verifique agents.personas["${role}"] e a env var do token no manage.config.json.`);
    }

    const header = commentHeader(signature, title);
    const newBody = `${header}\n${marker ? marker + '\n' : ''}\n${bodyText.trim()}\n`;

    if (args.dryRun) {
      return succeed(
        `dry-run: comentário na issue #${issue.number} como ${signature}`,
        {
          result: 'dry-run',
          role,
          signature,
          marker: markerRaw ?? null,
          append: appendMode,
          preview: newBody.slice(0, 200) + (newBody.length > 200 ? '…' : ''),
        },
      );
    }

    log.info(`Postando comentário na issue #${issue.number} como ${signature}...`);

    let existing = null;
    if (marker) {
      try {
        const comments = listIssueComments(issue.number, { shOpts });
        existing = comments.find((c) => typeof c.body === 'string' && c.body.includes(marker));
      } catch (err) {
        return fail(
          `Falha ao listar comentários da issue #${issue.number}: ${err.message}`,
          'Verifique a autenticação da persona (token válido? conta é colaboradora do repo?).',
        );
      }
    }

    let commentResult, action;
    try {
      if (existing) {
        const updatedBody = appendMode
          ? `${existing.body.trimEnd()}\n\n---\n\n${bodyText.trim()}\n`
          : newBody;
        checkJournalBodyLength(updatedBody);
        commentResult = patchIssueComment(existing.id, updatedBody, { shOpts });
        action = appendMode ? 'acrescentado' : 'atualizado';
      } else {
        checkJournalBodyLength(newBody);
        commentResult = createIssueComment(issue.number, newBody, { shOpts });
        action = 'criado';
      }
    } catch (err) {
      if (err.message && err.message.includes('65536')) {
        return fail(err.message, 'Reduza o tamanho do --body-file ou divida em múltiplos comentários.');
      }
      return fail(
        `Falha ao ${existing ? 'atualizar' : 'criar'} comentário: ${err.message}`,
        'Verifique a autenticação da persona (token válido? conta é colaboradora do repo?).',
      );
    }

    return succeed(
      `#${issue.number}: comentário ${action} como ${signature} — ${commentResult.html_url}`,
      {
        issue_number: issue.number,
        role,
        signature,
        result: action,
        comment_id: commentResult.id,
        url: commentResult.html_url,
      },
    );
  },
};
