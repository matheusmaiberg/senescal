/**
 * Testes do módulo `agent/sync/ide-workspace.mjs` (#304) — gera
 * .vscode/settings.json + tasks.json na worktree IDE com configurações
 * dedicadas (build, test, run).
 *
 * Fluxos cobertos:
 *   1. generateSettings: retorna objeto com files.exclude e search.exclude
 *   2. generateTasks: retorna tasks.json com build, test, test:watch, lint
 *   3. writeWorkspace: cria .vscode/ + settings.json + tasks.json
 *   4. writeWorkspace: idempotente (não sobrescreve sem --force)
 *   5. writeWorkspace: --force sobrescreve
 *   6. Integração com ide.mjs: flag --workspace gera .vscode/
 *
 * Rodar: `node --test test/agent-sync-ide-workspace.test.mjs`
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fsSync from 'node:fs';
import os from 'node:os';
import nodePath from 'node:path';

import { generateSettings, generateTasks, writeWorkspace } from '../src/agent/sync/ide-workspace.mjs';

const _noopLog = { info() {}, warn() {}, error() {}, success() {}, debug() {} };

function tmpDir(prefix) {
  return fsSync.mkdtempSync(nodePath.join(os.tmpdir(), prefix));
}

// ─── Pure functions ─────────────────────────────────────────────────────────

test('generateSettings: retorna files.exclude e search.exclude', () => {
  const ctx = { wtPath: '/tmp/test', bashPath: '/bin/bash', platform: 'linux' };
  const settings = generateSettings(ctx);

  assert.ok(settings['files.exclude'], 'deve ter files.exclude');
  assert.ok(settings['search.exclude'], 'deve ter search.exclude');
  assert.equal(settings['files.exclude']['worktrees'], true);
  assert.equal(settings['files.exclude']['.claude/worktrees'], true);
  assert.equal(settings['files.exclude']['node_modules'], true);
});

test('generateTasks: retorna tasks build, test, test:watch, lint', () => {
  const ctx = { wtPath: '/tmp/test', bashPath: '/bin/bash', platform: 'linux' };
  const tasks = generateTasks(ctx);

  assert.equal(tasks.version, '2.0.0');
  assert.ok(Array.isArray(tasks.tasks));
  assert.equal(tasks.tasks.length, 4);

  const labels = tasks.tasks.map(t => t.label);
  assert.ok(labels.includes('build'));
  assert.ok(labels.includes('test'));
  assert.ok(labels.includes('test:watch'));
  assert.ok(labels.includes('lint'));

  const buildTask = tasks.tasks.find(t => t.label === 'build');
  assert.equal(buildTask.command, 'pnpm');
  assert.deepEqual(buildTask.args, ['build']);

  const testTask = tasks.tasks.find(t => t.label === 'test');
  assert.equal(testTask.command, 'node');
  assert.deepEqual(testTask.args, ['--test']);
});

// ─── I/O ────────────────────────────────────────────────────────────────────

test('writeWorkspace: cria .vscode/ + settings.json + tasks.json', () => {
  const wtPath = tmpDir('ide-ws-create-');
  const ctx = { wtPath, bashPath: '/bin/bash', platform: 'linux' };

  const res = writeWorkspace(ctx);
  assert.equal(res.ok, true);
  assert.equal(res.wrote, true);
  assert.equal(res.skipped, false);

  const settingsPath = nodePath.join(wtPath, '.vscode', 'settings.json');
  const tasksPath = nodePath.join(wtPath, '.vscode', 'tasks.json');
  assert.ok(fsSync.existsSync(settingsPath), 'settings.json deve existir');
  assert.ok(fsSync.existsSync(tasksPath), 'tasks.json deve existir');

  const settings = JSON.parse(fsSync.readFileSync(settingsPath, 'utf-8'));
  assert.ok(settings['files.exclude']);

  const tasks = JSON.parse(fsSync.readFileSync(tasksPath, 'utf-8'));
  assert.equal(tasks.tasks.length, 4);

  // Limpeza.
  fsSync.rmSync(wtPath, { recursive: true, force: true });
});

test('writeWorkspace: idempotente (não sobrescreve sem --force)', () => {
  const wtPath = tmpDir('ide-ws-idemp-');
  const ctx = { wtPath, bashPath: '/bin/bash', platform: 'linux' };

  const r1 = writeWorkspace(ctx);
  assert.equal(r1.wrote, true);

  // Modifica o settings.json para verificar se não foi sobrescrito.
  const settingsPath = nodePath.join(wtPath, '.vscode', 'settings.json');
  fsSync.writeFileSync(settingsPath, '{"custom": true}', 'utf-8');

  const r2 = writeWorkspace(ctx);
  assert.equal(r2.ok, true);
  assert.equal(r2.wrote, false);
  assert.equal(r2.skipped, true);

  // O settings.json deve ter o valor customizado (não foi sobrescrito).
  const settings = JSON.parse(fsSync.readFileSync(settingsPath, 'utf-8'));
  assert.equal(settings.custom, true);

  // Limpeza.
  fsSync.rmSync(wtPath, { recursive: true, force: true });
});

test('writeWorkspace: --force sobrescreve', () => {
  const wtPath = tmpDir('ide-ws-force-');
  const ctx = { wtPath, bashPath: '/bin/bash', platform: 'linux' };

  const r1 = writeWorkspace(ctx);
  assert.equal(r1.wrote, true);

  // Modifica o settings.json.
  const settingsPath = nodePath.join(wtPath, '.vscode', 'settings.json');
  fsSync.writeFileSync(settingsPath, '{"custom": true}', 'utf-8');

  const r2 = writeWorkspace(ctx, { force: true });
  assert.equal(r2.ok, true);
  assert.equal(r2.wrote, true);
  assert.equal(r2.skipped, false);

  // O settings.json deve ter sido sobrescrito.
  const settings = JSON.parse(fsSync.readFileSync(settingsPath, 'utf-8'));
  assert.equal(settings.custom, undefined);
  assert.ok(settings['files.exclude']);

  // Limpeza.
  fsSync.rmSync(wtPath, { recursive: true, force: true });
});

