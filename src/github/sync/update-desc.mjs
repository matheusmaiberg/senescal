/**
 * github/sync/update-desc.mjs — Atualiza body de DraftIssue ou Issue
 *
 * Comando: prismanage github sync update-desc --title <titulo> --body <texto>
 *          prismanage github sync update-desc --title <titulo> --body-file <arquivo>
 *
 * Flags:
 *   --title, -t     Substring do título (obrigatório)
 *   --body, -b      Novo body em texto direto
 *   --body-file, -f Caminho para arquivo com o novo body
 */

import { readFileSync, existsSync } from 'node:fs';
import { requireToken } from '../lib/auth.mjs';
import {
  resolveIssueOrDraft,
  execGraphQL,
} from '../lib/github.mjs';
import { ghCli } from '../lib/sh.mjs';

export default {
  name: 'github-sync-update-desc',
  description: 'Atualiza body de DraftIssue ou Issue no GitHub Projects',
  when: ['manual'],
  supports_dry_run: true,

  async run(ctx) {
    const { log, paths, args } = ctx;
    const { dryRun, flags } = args;

    const title    = flags.title ?? flags.t;
    const body     = flags.body  ?? flags.b;
    const bodyFile = flags['body-file'] ?? flags.f;

    if (!title) {
      return {
        ok: false,
        message: '--title (-t) é obrigatório',
        fix_hint: 'Uso: prismanage github sync update-desc --title <titulo> --body <texto>',
      };
    }
    if (!body && !bodyFile) {
      return {
        ok: false,
        message: 'Forneça --body (-b) ou --body-file (-f)',
        fix_hint: 'Uso: prismanage github sync update-desc --title <titulo> --body-file <arquivo>',
      };
    }

    if (bodyFile && !existsSync(bodyFile)) {
      return {
        ok: false,
        message: `Arquivo não encontrado: ${bodyFile}`,
        fix_hint: 'Verifique o caminho do arquivo --body-file',
      };
    }

    const auth = requireToken();
    if (!auth.ok) {
      return { ok: false, message: auth.error, fix_hint: 'Execute: gh auth login' };
    }

    const newBody = bodyFile ? readFileSync(bodyFile, 'utf-8') : body;

    if (dryRun) {
      log.warn('Modo --dry-run: nenhuma ação executada');
      return {
        ok: true,
        dry_run: true,
        message: `Atualizaria body de issue com título "${title}"`,
        details: [
          `Título buscado: "${title}"`,
          bodyFile ? `Body de arquivo: ${bodyFile}` : `Body inline (${body?.length ?? 0} chars)`,
        ],
      };
    }

    log.info(`Buscando "${title}" no projeto...`);

    let resolved;
    try {
      resolved = resolveIssueOrDraft(title);
    } catch (err) {
      return {
        ok: false,
        message: err.message,
        fix_hint: 'Verifique o título no GitHub Projects',
      };
    }

    if (resolved.type === 'draft') {
      log.info(`DraftIssue encontrado: "${resolved.title}"`);

      const mutation = `
        mutation($id: ID!, $body: String!) {
          updateProjectV2DraftIssue(input: { draftIssueId: $id, body: $body }) {
            draftIssue { id title }
          }
        }
      `;
      execGraphQL(mutation, { id: resolved.draftId, body: newBody });

      return {
        ok: true,
        message: `Body atualizado: DraftIssue "${resolved.title}"`,
        details: [`Body: ${newBody.substring(0, 80)}${newBody.length > 80 ? '...' : ''}`],
      };
    }

    // Issue real
    log.info(`Issue encontrada: #${resolved.number} — "${resolved.title}"`);

    ghCli(['issue', 'edit', String(resolved.number), '--body', newBody], { cwd: paths.root });

    return {
      ok: true,
      message: `Body atualizado: Issue #${resolved.number} "${resolved.title}"`,
      details: [`Body: ${newBody.substring(0, 80)}${newBody.length > 80 ? '...' : ''}`],
    };
  },
};
