/**
 * Testes do módulo `agent/sync/ide-workspace-file.mjs` — gera
 * .prismanage/registry/prismanage.code-workspace a partir do registry
 * consolidado (worktrees ativas).
 *
 * Fluxos cobertos:
 *   1. generateWorkspaceFile: retorna objeto com folders + settings
 *   2. generateWorkspaceFile: ordem correta (IDE → agentes → main)
 *   3. generateWorkspaceFile: exclui worktrees inativas
 *   4. writeWorkspaceFile: cria o .code-workspace file
 *   5. writeWorkspaceFile: idempotente (não sobrescreve sem --force)
 *   6. writeWorkspaceFile: --force sobrescreve
 *
 * Rodar: `node --test test/agent-sync-ide-workspace-file.test.mjs`
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fsSync from 'node:fs';
import os from 'node:os';
import nodePath from 'node:path';

import {
  generateWorkspaceFile,
  writeWorkspaceFile,
  workspaceFilePath,
} from '../src/agent/sync/ide-workspace-file.mjs';

const _noopLog = { info() {}, warn() {}, error() {}, success() {}, debug() {} };

function tmpDir(prefix) {
  return fsSync.mkdtempSync(nodePath.join(os.tmpdir(), prefix));
}

// ─── Pure functions ─────────────────────────────────────────────────────────

test('generateWorkspaceFile: retorna objeto com folders + settings', () => {
  const ctx = {
    rootPath: '/tmp/test',
    integrationBranch: 'master',
    bashPath: '/bin/bash',
    platform: 'linux',
  };
  const worktrees = [];

  const result = generateWorkspaceFile(ctx, worktrees);
  assert.ok(Array.isArray(result.folders), 'deve ter folders');
  assert.ok(result.settings, 'deve ter settings');
  assert.ok(result.settings['files.exclude'], 'settings deve ter files.exclude');
});

test('generateWorkspaceFile: ordem correta (IDE → agentes → main)', () => {
  const ctx = {
    rootPath: '/tmp/test',
    integrationBranch: 'master',
    bashPath: '/bin/bash',
    platform: 'linux',
  };
  const worktrees = [
    { id: 'main', path: '/tmp/test', branch: 'master', status: 'active' },
    { id: 'agent1', path: '/tmp/test/worktrees/agent1', branch: 'agent/agent1', status: 'active' },
    { id: 'ide', path: '/tmp/test/worktrees/ide', branch: 'master', status: 'active' },
  ];

  const result = generateWorkspaceFile(ctx, worktrees);

  assert.equal(result.folders.length, 3);
  assert.equal(result.folders[0].name, 'ide (master)');
  assert.equal(result.folders[1].name, 'agent1');
  assert.equal(result.folders[2].name, 'main (detached)');
});

test('generateWorkspaceFile: exclui worktrees inativas', () => {
  const ctx = {
    rootPath: '/tmp/test',
    integrationBranch: 'master',
    bashPath: '/bin/bash',
    platform: 'linux',
  };
  const worktrees = [
    { id: 'main', path: '/tmp/test', branch: 'master', status: 'active' },
    { id: 'agent1', path: '/tmp/test/worktrees/agent1', branch: 'agent/agent1', status: 'merged' },
    { id: 'agent2', path: '/tmp/test/worktrees/agent2', branch: 'agent/agent2', status: 'active' },
  ];

  const result = generateWorkspaceFile(ctx, worktrees);

  // Só main e agent2 (agent1 está merged).
  assert.equal(result.folders.length, 2);
  const names = result.folders.map(f => f.name);
  assert.ok(names.includes('agent2'));
  assert.ok(names.includes('main (detached)'));
  assert.ok(!names.includes('agent1'));
});

test('generateWorkspaceFile: paths relativos à raiz', () => {
  const ctx = {
    rootPath: '/tmp/test',
    integrationBranch: 'master',
    bashPath: '/bin/bash',
    platform: 'linux',
  };
  const worktrees = [
    { id: 'ide', path: '/tmp/test/worktrees/ide', branch: 'master', status: 'active' },
    { id: 'agent1', path: '/tmp/test/worktrees/agent1', branch: 'agent/agent1', status: 'active' },
  ];

  const result = generateWorkspaceFile(ctx, worktrees);

  assert.equal(result.folders[0].path, 'worktrees/ide');
  assert.equal(result.folders[1].path, 'worktrees/agent1');
});

// ─── I/O ────────────────────────────────────────────────────────────────────

test('workspaceFilePath: retorna caminho correto', () => {
  const wsPath = workspaceFilePath('/tmp/test');
  // Normaliza para forward slashes (cross-platform).
  const normalized = wsPath.replace(/\\/g, '/');
  assert.equal(normalized, '/tmp/test/.prismanage/registry/prismanage.code-workspace');
});

test('writeWorkspaceFile: cria o .code-workspace file', () => {
  const rootPath = tmpDir('ide-ws-file-create-');

  // Cria .prismanage/registry/worktrees.json mock.
  const registryDir = nodePath.join(rootPath, '.prismanage', 'registry');
  fsSync.mkdirSync(registryDir, { recursive: true });
  fsSync.writeFileSync(
    nodePath.join(registryDir, 'worktrees.json'),
    JSON.stringify({
      version: 1,
      worktrees: {
        main: { id: 'main', path: rootPath, branch: 'master', status: 'active' },
      },
    }),
    'utf-8'
  );

  const ctx = {
    rootPath,
    integrationBranch: 'master',
    bashPath: '/bin/bash',
    platform: 'linux',
  };

  const res = writeWorkspaceFile(ctx);
  assert.equal(res.ok, true);
  assert.equal(res.wrote, true);
  assert.equal(res.skipped, false);

  const wsPath = workspaceFilePath(rootPath);
  assert.ok(fsSync.existsSync(wsPath), '.code-workspace deve existir');

  const workspace = JSON.parse(fsSync.readFileSync(wsPath, 'utf-8'));
  assert.ok(Array.isArray(workspace.folders));
  assert.ok(workspace.settings);

  // Limpeza.
  fsSync.rmSync(rootPath, { recursive: true, force: true });
});

test('writeWorkspaceFile: idempotente (não sobrescreve sem --force)', () => {
  const rootPath = tmpDir('ide-ws-file-idemp-');

  // Cria .prismanage/registry/worktrees.json mock.
  const registryDir = nodePath.join(rootPath, '.prismanage', 'registry');
  fsSync.mkdirSync(registryDir, { recursive: true });
  fsSync.writeFileSync(
    nodePath.join(registryDir, 'worktrees.json'),
    JSON.stringify({
      version: 1,
      worktrees: {
        main: { id: 'main', path: rootPath, branch: 'master', status: 'active' },
      },
    }),
    'utf-8'
  );

  const ctx = {
    rootPath,
    integrationBranch: 'master',
    bashPath: '/bin/bash',
    platform: 'linux',
  };

  const r1 = writeWorkspaceFile(ctx);
  assert.equal(r1.wrote, true);

  // Modifica o .code-workspace para verificar se não foi sobrescrito.
  const wsPath = workspaceFilePath(rootPath);
  fsSync.writeFileSync(wsPath, '{"custom": true}', 'utf-8');

  const r2 = writeWorkspaceFile(ctx);
  assert.equal(r2.ok, true);
  assert.equal(r2.wrote, false);
  assert.equal(r2.skipped, true);

  // O .code-workspace deve ter o valor customizado (não foi sobrescrito).
  const workspace = JSON.parse(fsSync.readFileSync(wsPath, 'utf-8'));
  assert.equal(workspace.custom, true);

  // Limpeza.
  fsSync.rmSync(rootPath, { recursive: true, force: true });
});

test('writeWorkspaceFile: --force sobrescreve', () => {
  const rootPath = tmpDir('ide-ws-file-force-');

  // Cria .prismanage/registry/worktrees.json mock.
  const registryDir = nodePath.join(rootPath, '.prismanage', 'registry');
  fsSync.mkdirSync(registryDir, { recursive: true });
  fsSync.writeFileSync(
    nodePath.join(registryDir, 'worktrees.json'),
    JSON.stringify({
      version: 1,
      worktrees: {
        main: { id: 'main', path: rootPath, branch: 'master', status: 'active' },
      },
    }),
    'utf-8'
  );

  const ctx = {
    rootPath,
    integrationBranch: 'master',
    bashPath: '/bin/bash',
    platform: 'linux',
  };

  const r1 = writeWorkspaceFile(ctx);
  assert.equal(r1.wrote, true);

  // Modifica o .code-workspace.
  const wsPath = workspaceFilePath(rootPath);
  fsSync.writeFileSync(wsPath, '{"custom": true}', 'utf-8');

  const r2 = writeWorkspaceFile(ctx, { force: true });
  assert.equal(r2.ok, true);
  assert.equal(r2.wrote, true);
  assert.equal(r2.skipped, false);

  // O .code-workspace deve ter sido sobrescrito.
  const workspace = JSON.parse(fsSync.readFileSync(wsPath, 'utf-8'));
  assert.equal(workspace.custom, undefined);
  assert.ok(workspace.folders);

  // Limpeza.
  fsSync.rmSync(rootPath, { recursive: true, force: true });
});
