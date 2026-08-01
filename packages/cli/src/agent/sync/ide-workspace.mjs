/**
 * agent/sync/ide-workspace.mjs — Gera .vscode/settings.json + tasks.json na
 * worktree IDE com configurações dedicadas (build, test, run).
 *
 * ## Arquitetura (desacoplamento pragmático)
 *
 * 1. **Pure Layer** — generateSettings / generateTasks: zero I/O, só retornam
 *    objetos JS a partir do WorkspaceContext (fácil de testar).
 * 2. **I/O Layer** — writeWorkspace: escreve .vscode/ na worktree. Idempotente:
 *    não sobrescreve se já existe (a menos de --force).
 *
 * Reutiliza detectPlatform / detectBashPath de vscode-profiles.mjs (fonte única
 * de detecção de ambiente).
 *
 * Comando: prismanage agent sync ide --workspace [--force]
 *
 * severity: 'error'  ·  when: ['manual']
 */

import path from 'node:path';
import fs from 'node:fs';

// ============================================================================
// LAYER 1: Pure (zero I/O)
// ============================================================================

/**
 * Contexto mínimo para geração dos arquivos .vscode/.
 * @typedef {{ wtPath: string, bashPath: string, platform: 'windows'|'darwin'|'linux' }} WorkspaceContext
 */

/**
 * Gera o conteúdo de .vscode/settings.json.
 *
 * Exclui da busca/indexação do VS Code:
 *   - worktrees/ (outras worktrees de agente)
 *   - .claude/worktrees/ (worktrees do Claude)
 *   - node_modules (dependências)
 *
 * Pura: não toca no filesystem.
 *
 * @param {WorkspaceContext} _ctx
 * @returns {object} settings (parseable como JSON)
 */
export function generateSettings(_ctx) {
  return {
    'files.exclude': {
      'worktrees': true,
      '.claude/worktrees': true,
      'node_modules': true,
    },
    'search.exclude': {
      'worktrees': true,
      '.claude/worktrees': true,
      'node_modules': true,
    },
  };
}

/**
 * Gera o conteúdo de .vscode/tasks.json.
 *
 * Tasks:
 *   - build: `pnpm build`
 *   - test: `cd packages/cli && node --test`
 *   - test:watch: `cd packages/cli && node --test --watch`
 *   - lint: `tsc --noEmit`
 *
 * Pura: não toca no filesystem.
 *
 * @param {WorkspaceContext} _ctx
 * @returns {object} tasks (parseable como JSON, formato VS Code)
 */
export function generateTasks(_ctx) {
  return {
    version: '2.0.0',
    tasks: [
      {
        label: 'build',
        type: 'shell',
        command: 'pnpm',
        args: ['build'],
        problemMatcher: ['$tsc'],
        group: { kind: 'build', isDefault: true },
      },
      {
        label: 'test',
        type: 'shell',
        command: 'node',
        args: ['--test'],
        options: { cwd: '${workspaceFolder}/packages/cli' },
        problemMatcher: [],
        group: { kind: 'test', isDefault: true },
      },
      {
        label: 'test:watch',
        type: 'shell',
        command: 'node',
        args: ['--test', '--watch'],
        options: { cwd: '${workspaceFolder}/packages/cli' },
        problemMatcher: [],
        group: 'test',
      },
      {
        label: 'lint',
        type: 'shell',
        command: 'tsc',
        args: ['--noEmit'],
        problemMatcher: ['$tsc'],
      },
    ],
  };
}

// ============================================================================
// LAYER 2: I/O (write)
// ============================================================================

/**
 * Resultado da escrita de workspace.
 * @typedef {{
 *   ok: boolean,
 *   wrote: boolean,
 *   skipped: boolean,
 *   settingsPath: string,
 *   tasksPath: string,
 *   message: string,
 *   details: string[],
 * }} WriteWorkspaceResult
 */

/**
 * Escreve .vscode/settings.json + tasks.json na worktree IDE.
 *
 * Comportamento:
 *   - Se .vscode/ não existe: cria e escreve os dois arquivos.
 *   - Se .vscode/ já existe e force=false: pula com aviso (idempotente).
 *   - Se .vscode/ já existe e force=true: sobrescreve.
 *
 * @param {WorkspaceContext} ctx
 * @param {{ force?: boolean }} [opts]
 * @returns {WriteWorkspaceResult}
 */
export function writeWorkspace(ctx, { force = false } = {}) {
  const vscodeDir = path.join(ctx.wtPath, '.vscode');
  const settingsPath = path.join(vscodeDir, 'settings.json');
  const tasksPath = path.join(vscodeDir, 'tasks.json');

  // Idempotência: se .vscode/ já existe e não é --force, pula.
  if (fs.existsSync(vscodeDir) && !force) {
    return {
      ok: true,
      wrote: false,
      skipped: true,
      settingsPath,
      tasksPath,
      message: `.vscode/ já existe em ${ctx.wtPath} (use --force para sobrescrever)`,
      details: [
        `Settings: ${settingsPath}`,
        `Tasks: ${tasksPath}`,
      ],
    };
  }

  // Cria .vscode/ se necessário.
  fs.mkdirSync(vscodeDir, { recursive: true });

  // Escreve settings.json de forma atômica (tmp + rename).
  const settings = generateSettings(ctx);
  writeAtomic(settingsPath, settings);

  // Escreve tasks.json de forma atômica.
  const tasks = generateTasks(ctx);
  writeAtomic(tasksPath, tasks);

  return {
    ok: true,
    wrote: true,
    skipped: false,
    settingsPath,
    tasksPath,
    message: `.vscode/ gerado em ${ctx.wtPath} (settings.json + tasks.json)`,
    details: [
      `Settings: ${settingsPath}`,
      `Tasks: ${tasksPath}`,
      'Tasks disponíveis: build, test, test:watch, lint',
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
