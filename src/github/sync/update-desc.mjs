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
import { spawnSync } from 'node:child_process';
import {
  requireToken,
  findDraftIssue,
  findIssue,
  execGraphQL,
} from '../lib/graphql.mjs';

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

    try {
      requireToken();
    } catch (err) {
      return { ok: false, message: err.message, fix_hint: 'Execute: gh auth login' };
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

    // Tenta DraftIssue primeiro, depois Issue real
    log.info(`Buscando "${title}" no projeto...`);

    // Tentativa 1: DraftIssue
    try {
      const draft = findDraftIssue(title);
      log.info(`DraftIssue encontrado: "${draft.title}"`);

      const mutation = `
        mutation($id: ID!, $body: String!) {
          updateProjectV2DraftIssue(input: { draftIssueId: $id, body: $body }) {
            draftIssue { id title }
          }
        }
      `;
      execGraphQL(mutation, { id: draft.draftId, body: newBody });

      return {
        ok: true,
        message: `Body atualizado: DraftIssue "${draft.title}"`,
        details: [`Body: ${newBody.substring(0, 80)}${newBody.length > 80 ? '...' : ''}`],
      };
    } catch (draftErr) {
      // Não era DraftIssue — tenta Issue real
    }

    // Tentativa 2: Issue real
    try {
      const issue = findIssue(title);
      log.info(`Issue encontrada: #${issue.number} — "${issue.title}"`);

      spawnSync('gh', ['issue', 'edit', String(issue.number), '--body', newBody], {
        cwd: paths.root,
        stdio: 'inherit',
        timeout: 30000,
      });

      return {
        ok: true,
        message: `Body atualizado: Issue #${issue.number} "${issue.title}"`,
        details: [`Body: ${newBody.substring(0, 80)}${newBody.length > 80 ? '...' : ''}`],
      };
    } catch (issueErr) {
      return {
        ok: false,
        message: `Nenhum DraftIssue ou Issue encontrado com título "${title}"`,
        fix_hint: 'Verifique o título no GitHub Projects',
      };
    }
  },
};
