/**
 * Testes do módulo `agent/sync/ide-editor.mjs` (#305) — detecção e abertura
 * de editores IDE com desacoplamento ports & adapters.
 *
 * Fluxos cobertos:
 *   1. EDITORS — catálogo tem vscode, cursor, codium, idea, webstorm
 *   2. detectEditor — retorna primeiro disponível via ProcessPort.which
 *   3. detectEditor — retorna null quando nenhum editor no PATH
 *   4. buildOpenCommand — monta { cmd, args } sem I/O
 *   5. resolveEditorName — case-insensitive, null para desconhecido
 *   6. openEditor — com nome explícito abre o editor correto
 *   7. openEditor — auto-detect via ProcessPort
 *   8. openEditor — fallback quando nenhum editor detectado
 *   9. openEditor — nome inválido retorna mensagem de erro
 *  10. openEditor — ProcessPort injetável (teste não depende de I/O real)
 *  11. defaultProcessPort — which encontra binário real (smoke test)
 *
 * Rodar: `cd packages/cli && node --test test/agent-sync-ide-editor.test.mjs`
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  EDITORS,
  detectEditor,
  buildOpenCommand,
  resolveEditorName,
  openEditor,
  defaultProcessPort,
} from '../src/agent/sync/ide-editor.mjs';

// ─── Helpers ────────────────────────────────────────────────────────────────

/**
 * Cria um ProcessPort mock com `which` retornando caminhos fixos por binary.
 * `spawnCalls` captura todas as chamadas de spawn para verificação.
 * @param {Record<string, string|null>} whichMap — binary → path (null = não encontrado)
 * @returns {{ port: import('../src/agent/sync/ide-editor.mjs').ProcessPort, spawnCalls: Array }}
 */
function mockProcessPort(whichMap = {}, spawnResult = { ok: true }) {
  const spawnCalls = [];
  return {
    port: {
      which(bin) { return whichMap[bin] ?? null; },
      spawn(cmd, args, opts) { spawnCalls.push({ cmd, args, opts }); return spawnResult; },
    },
    spawnCalls,
  };
}

// ─── Catálogo ───────────────────────────────────────────────────────────────

test('EDITORS: catálogo tem vscode, cursor, codium, idea, webstorm', () => {
  const keys = Object.keys(EDITORS);
  assert.ok(keys.includes('vscode'));
  assert.ok(keys.includes('cursor'));
  assert.ok(keys.includes('codium'));
  assert.ok(keys.includes('idea'));
  assert.ok(keys.includes('webstorm'));

  // Cada entrada tem name, binary, args.
  for (const [key, spec] of Object.entries(EDITORS)) {
    assert.equal(typeof spec.name, 'string', `${key}.name deve ser string`);
    assert.equal(typeof spec.binary, 'string', `${key}.binary deve ser string`);
    assert.ok(Array.isArray(spec.args), `${key}.args deve ser array`);
  }
});

// ─── detectEditor (pura) ───────────────────────────────────────────────────

test('detectEditor: retorna primeiro editor disponível (vscode)', () => {
  const { port } = mockProcessPort({
    code: '/usr/bin/code',
    cursor: '/usr/bin/cursor',
  });

  const spec = detectEditor(port);
  assert.ok(spec);
  assert.equal(spec.key, 'vscode');
  assert.equal(spec.binary, 'code');
  assert.equal(spec.name, 'VS Code');
});

test('detectEditor: pula vscode se não disponível e encontra cursor', () => {
  const { port } = mockProcessPort({
    cursor: '/usr/bin/cursor',
  });

  const spec = detectEditor(port);
  assert.ok(spec);
  assert.equal(spec.key, 'cursor');
  assert.equal(spec.binary, 'cursor');
});

test('detectEditor: retorna null quando nenhum editor no PATH', () => {
  const { port } = mockProcessPort({});

  const spec = detectEditor(port);
  assert.equal(spec, null);
});

// ─── buildOpenCommand (pura) ───────────────────────────────────────────────

test('buildOpenCommand: monta { cmd, args } sem I/O', () => {
  const spec = { name: 'VS Code', binary: 'code', args: [], key: 'vscode' };
  const result = buildOpenCommand(spec, '/tmp/worktree');

  assert.equal(result.cmd, 'code');
  assert.deepEqual(result.args, ['/tmp/worktree']);
});

test('buildOpenCommand: preserva args extras do spec', () => {
  const spec = { name: 'Test', binary: 'test-editor', args: ['--new-window'], key: 'test' };
  const result = buildOpenCommand(spec, '/tmp/wt');

  assert.equal(result.cmd, 'test-editor');
  assert.deepEqual(result.args, ['--new-window', '/tmp/wt']);
});

// ─── resolveEditorName (pura) ─────────────────────────────────────────────

test('resolveEditorName: case-insensitive', () => {
  const spec = resolveEditorName('Cursor');
  assert.ok(spec);
  assert.equal(spec.key, 'cursor');
  assert.equal(spec.binary, 'cursor');
});

test('resolveEditorName: null para nome desconhecido', () => {
  assert.equal(resolveEditorName('notepad'), null);
  assert.equal(resolveEditorName(''), null);
});

// ─── openEditor (I/O com port injetável) ──────────────────────────────────

test('openEditor: com nome explícito abre o editor correto', () => {
  const { port, spawnCalls } = mockProcessPort({});

  const result = openEditor('/tmp/wt', 'cursor', port);
  assert.equal(result.opened, true);
  assert.equal(result.fallback, false);
  assert.ok(result.editor);
  assert.equal(result.editor.key, 'cursor');
  assert.equal(result.editor.name, 'Cursor');
  assert.match(result.message, /Cursor.*aberto/);

  // Verifica spawn.
  assert.equal(spawnCalls.length, 1);
  assert.equal(spawnCalls[0].cmd, 'cursor');
  assert.deepEqual(spawnCalls[0].args, ['/tmp/wt']);
});

test('openEditor: auto-detect via ProcessPort (primeiro disponível)', () => {
  const { port, spawnCalls } = mockProcessPort({
    codium: '/usr/bin/codium',
  });

  const result = openEditor('/tmp/wt', null, port);
  assert.equal(result.opened, true);
  assert.equal(result.editor?.key, 'codium');
  assert.equal(spawnCalls.length, 1);
  assert.equal(spawnCalls[0].cmd, 'codium');
});

test('openEditor: fallback quando nenhum editor detectado (mensagem genérica)', () => {
  const { port, spawnCalls } = mockProcessPort({});

  const result = openEditor('/tmp/wt', null, port);
  assert.equal(result.opened, false);
  assert.equal(result.fallback, true);
  assert.equal(result.editor, null);
  assert.match(result.message, /Nenhum editor detectado/);
  assert.match(result.message, /abra manualmente/);
  assert.match(result.message, /\/tmp\/wt/);
  // NÃO deve mencionar "code" (VS Code) hardcoded.
  assert.doesNotMatch(result.message, /code \/tmp\/wt/);
  assert.equal(spawnCalls.length, 0);
});


test('openEditor: nome inválido retorna mensagem de erro', () => {
  const { port, spawnCalls } = mockProcessPort({});

  const result = openEditor('/tmp/wt', 'notepad', port);
  assert.equal(result.opened, false);
  assert.equal(result.fallback, false);
  assert.equal(result.editor, null);
  assert.match(result.message, /não conhecido/);
  assert.match(result.message, /vscode.*cursor/);
  assert.equal(spawnCalls.length, 0);
});

test('openEditor: nome explícito NÃO precisa de which (abre direto)', () => {
  // Mesmo que which não encontre nada, se o nome é conhecido, abre.
  const { port, spawnCalls } = mockProcessPort({});

  const result = openEditor('/tmp/wt', 'webstorm', port);
  assert.equal(result.opened, true);
  assert.equal(result.editor?.key, 'webstorm');
  assert.equal(spawnCalls.length, 1);
});


test('openEditor: spawn com erro retorna falha', () => {
  const { port, spawnCalls } = mockProcessPort(
    { cursor: '/usr/bin/cursor' },
    { ok: false, message: 'Erro ao spawnar cursor: comando não encontrado' }
  );

  const result = openEditor('/tmp/wt', 'cursor', port);
  assert.equal(result.opened, false);
  assert.equal(result.fallback, false);
  assert.ok(result.editor);
  assert.equal(result.editor.key, 'cursor');
  assert.match(result.message, /Falha ao abrir Cursor/);
  assert.match(result.message, /comando não encontrado/);
  assert.equal(spawnCalls.length, 1);
});

test('openEditor: spawn com status não-zero retorna falha', () => {
  const { port, spawnCalls } = mockProcessPort(
    { vscode: '/usr/bin/code' },
    { ok: false, message: 'code exitou com código 1' }
  );

  const result = openEditor('/tmp/wt', 'vscode', port);
  assert.equal(result.opened, false);
  assert.equal(result.fallback, false);
  assert.ok(result.editor);
  assert.equal(result.editor.key, 'vscode');
  assert.match(result.message, /Falha ao abrir VS Code/);
  assert.match(result.message, /código 1/);
  assert.equal(spawnCalls.length, 1);
});

// ─── defaultProcessPort (smoke test — I/O real, não mock) ─────────────────

test('defaultProcessPort: which retorna string|null (smoke)', () => {
  const port = defaultProcessPort();
  assert.equal(typeof port.which, 'function');
  assert.equal(typeof port.spawn, 'function');

  // Binário que quase certamente não existe.
  const result = port.which('prismanage-nonexistent-binary-xyz');
  assert.equal(result, null);
});

test('defaultProcessPort: which encontra binário real (node)', () => {
  const port = defaultProcessPort();
  // node está sempre disponível (estamos rodando nele).
  const nodePath = port.which('node');
  assert.ok(nodePath, 'node deve ser encontrado no PATH');
  assert.equal(typeof nodePath, 'string');
});

test('defaultProcessPort: spawn retorna { ok: boolean }', () => {
  const port = defaultProcessPort();
  // Spawn de comando que não existe deve retornar ok: false.
  const result = port.spawn('prismanage-nonexistent-cmd-xyz', [], {});
  assert.equal(typeof result, 'object');
  assert.equal(typeof result.ok, 'boolean');
  assert.equal(result.ok, false);
  assert.ok(result.message);
});
