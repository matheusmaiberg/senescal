/**
 * agent/sync/workspace.mjs — Regenera o .senescal/registry/senescal.code-workspace
 * a partir do registry consolidado (worktrees ativas).
 *
 * Comando: senescal agent sync workspace [--dry-run] [--force]
 *
 * Fluxo:
 *   1. Lê worktrees ativas do registry (.senescal/registry/worktrees.json)
 *   2. Gera o .code-workspace via writeWorkspaceFile
 *   3. Se já existe e force=false: pula com aviso (idempotente)
 *   4. Se --force: sobrescreve
 *
 * Não abre o editor — apenas gera o arquivo. Para abrir, use:
 *   code .senescal/registry/senescal.code-workspace
 *
 * severity: 'error'  ·  when: ['manual']
 */

import { writeWorkspaceFile, workspaceFilePath } from './ide-workspace-file.mjs';
import { detectPlatform, detectBashPath } from '#lib/platform';

export default {
  name: 'agent-sync-workspace',
  description: 'Regenera .senescal/registry/senescal.code-workspace com worktrees ativas',
  when: ['manual'],
  supports_dry_run: true,

  async run(ctx) {
    const { args } = ctx;
    const { dryRun, flags } = args;

    const rootPath = ctx.paths.root;
    const wsPath = workspaceFilePath(rootPath);

    // Contexto mínimo para geração.
    const wsCtx = {
      rootPath,
      integrationBranch: ctx.config?.agents?.integrationBranch ?? 'master',
      bashPath: detectBashPath(),
      platform: detectPlatform(),
    };

    // Dry-run: só mostra o que faria.
    if (dryRun) {
      return {
        ok: true,
        dry_run: true,
        message: `[dry-run] Regeneraria ${wsPath} com worktrees ativas do registry.`,
        details: [
          `Workspace: ${wsPath}`,
          'Le worktrees ativas de .senescal/registry/worktrees.json',
          'Use sem --dry-run para gerar o arquivo',
        ],
      };
    }

    // Gera o workspace file.
    const result = writeWorkspaceFile(wsCtx, { force: flags?.force === true });

    return {
      ok: result.ok,
      message: result.message,
      details: result.details,
      workspace: {
        path: result.workspacePath,
        foldersCount: result.foldersCount,
        wrote: result.wrote,
        skipped: result.skipped,
      },
    };
  },
};
