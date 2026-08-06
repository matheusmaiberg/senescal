/**
 * agent/sync/ide-workspace-file.mjs — Gera .prismanage/registry/prismanage.code-workspace
 * a partir do registry consolidado (.prismanage/registry/worktrees.json).
 *
 * ## Arquitetura (desacoplamento pragmático)
 *
 * 1. **Pure Layer** — generateWorkspaceFile: zero I/O, retorna objeto JS
 *    a partir da lista de worktrees ativas (fácil de testar).
 * 2. **I/O Layer** — writeWorkspaceFile: lê o registry + escreve o arquivo
 *    .code-workspace. Idempotente: não sobrescreve se já existe (a menos de --force).
 *
 * Formato do .code-workspace (multi-root):
 * {
 *   "folders": [
 *     { "path": "worktrees/ide", "name": "ide (master)" },
 *     { "path": "worktrees/agent1", "name": "agent1" },
 *     { "path": ".", "name": "main (detached)" }
 *   ],
 *   "settings": { ... }
 * }
 *
 * Comando: prismanage agent sync ide --workspace-file [--force]
 *          prismanage agent sync workspace [--force]
 *
 * severity: 'error'  ·  when: ['manual']
 */

import path from 'node:path';
import fs from 'node:fs';
import { readWorktrees } from '../lib/phase-registry.mjs';
import { generateSettings } from './ide-workspace.mjs';

// ============================================================================
// LAYER 1: Pure (zero I/O)
// ============================================================================

/**
 * Contexto mínimo para geração do .code-workspace.
 * @typedef {{
 *   rootPath: string,
 *   integrationBranch: string,
 *   bashPath: string,
 *   platform: 'windows'|'darwin'|'linux'
 * }} WorkspaceFileContext
 */

/**
 * Worktree ativa do registry.
 * @typedef {{
 *   id: string,
 *   path: string,
 *   branch: string,
 *   status: 'active'|'merged'|'removed'
 * }} ActiveWorktree
 */

/**
 * Gera o conteúdo do .code-workspace file.
 *
 * Ordem dos folders:
 *   1. IDE (branch = integrationBranch, id = "ide") — primeiro, é o principal
 *   2. Worktrees de agentes (branch != integrationBranch, id != "ide" && id != "main")
 *   3. Main (id = "main") — último, é só leitura/inspeção
 *
 * Pura: não toca no filesystem.
 *
 * @param {WorkspaceFileContext} ctx
 * @param {ActiveWorktree[]} worktrees — lista de worktrees ativas (do registry)
 * @returns {object} workspace (parseable como JSON, formato VS Code multi-root)
 */
export function generateWorkspaceFile(ctx, worktrees) {
  const { rootPath, integrationBranch } = ctx;

  // Classifica as worktrees por categoria.
  const ide = worktrees.find(wt => wt.id === 'ide' && wt.branch === integrationBranch);
  const main = worktrees.find(wt => wt.id === 'main');
  const agents = worktrees.filter(
    wt => wt.id !== 'ide' && wt.id !== 'main' && wt.status === 'active'
  );

  // Monta os folders (paths relativos à raiz).
  const folders = [];

  // 1. IDE (se existir).
  if (ide) {
    const relPath = path.relative(rootPath, ide.path).replace(/\\/g, '/');
    folders.push({
      path: relPath || '.',
      name: `ide (${integrationBranch})`,
    });
  }

  // 2. Agentes (ordenados por id para estabilidade).
  for (const wt of agents.sort((a, b) => a.id.localeCompare(b.id))) {
    const relPath = path.relative(rootPath, wt.path).replace(/\\/g, '/');
    folders.push({
      path: relPath || '.',
      name: wt.id,
    });
  }

  // 3. Main (detached) — por último.
  if (main) {
    folders.push({
      path: '.',
      name: 'main (detached)',
    });
  }

  // Settings herdados de ide-workspace.mjs (DRY).
  const settings = generateSettings(ctx);

  return {
    folders,
    settings,
  };
}

// ============================================================================
// LAYER 2: I/O (write)
// ============================================================================

/**
 * Resultado da escrita do workspace file.
 * @typedef {{
 *   ok: boolean,
 *   wrote: boolean,
 *   skipped: boolean,
 *   workspacePath: string,
 *   foldersCount: number,
 *   message: string,
 *   details: string[],
 * }} WriteWorkspaceFileResult
 */

/**
 * Caminho do .code-workspace file no registry.
 * @param {string} rootPath — raiz do repositório
 * @returns {string}
 */
export function workspaceFilePath(rootPath) {
  return path.join(rootPath, '.prismanage', 'registry', 'prismanage.code-workspace');
}

/**
 * Escreve .prismanage/registry/prismanage.code-workspace a partir do registry.
 *
 * Comportamento:
 *   - Lê worktrees ativas do registry (readWorktrees).
 *   - Gera o .code-workspace via generateWorkspaceFile (pure).
 *   - Se .code-workspace já existe e force=false: pula com aviso (idempotente).
 *   - Se .code-workspace já existe e force=true: sobrescreve.
 *
 * @param {WorkspaceFileContext} ctx
 * @param {{ force?: boolean }} [opts]
 * @returns {WriteWorkspaceFileResult}
 */
export function writeWorkspaceFile(ctx, { force = false } = {}) {
  const wsPath = workspaceFilePath(ctx.rootPath);

  // Idempotência: se já existe e não é --force, pula.
  if (fs.existsSync(wsPath) && !force) {
    return {
      ok: true,
      wrote: false,
      skipped: true,
      workspacePath: wsPath,
      foldersCount: 0,
      message: `.code-workspace já existe em ${wsPath} (use --force para sobrescrever)`,
      details: [
        `Workspace: ${wsPath}`,
        'Regenere com: prismanage agent sync workspace --force',
      ],
    };
  }

  // Lê worktrees ativas do registry.
  const data = readWorktrees();
  const worktrees = Object.values(data.worktrees).filter(wt => wt.status === 'active');

  // Gera o conteúdo do workspace file.
  const workspace = generateWorkspaceFile(ctx, worktrees);

  // Garante o diretório .prismanage/registry/.
  fs.mkdirSync(path.dirname(wsPath), { recursive: true });

  // Escreve de forma atômica (tmp + rename).
  writeAtomic(wsPath, workspace);

  return {
    ok: true,
    wrote: true,
    skipped: false,
    workspacePath: wsPath,
    foldersCount: workspace.folders.length,
    message: `.code-workspace gerado em ${wsPath} (${workspace.folders.length} folder(s))`,
    details: [
      `Workspace: ${wsPath}`,
      `Folders: ${workspace.folders.map(f => f.name).join(', ')}`,
      'Abra com: code .prismanage/registry/prismanage.code-workspace',
    ],
  };
}

/**
 * Escreve um objeto JSON em arquivo de forma atômica (tmp + rename).
 * @param {string} filePath - Caminho do arquivo
 * @param {object} data - Dados a escrever
 */
function writeAtomic(filePath, data) {
  const content = JSON.stringify(data, null, 2) + '\n';
  const tmp = `${filePath}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, content, 'utf-8');
  fs.renameSync(tmp, filePath);
}
