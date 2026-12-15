/**
 * Testes de process-detect.mjs.
 *
 * A detecção de processo real é impura (execSync CIM/ps) e depende do SO —
 * testar a função real em CI quebraria o hermetismo. Estes testes cobrem:
 *   - Helper puro `processListContainsNeedle` (matching normalizado sobre
 *     amostras CIM e wmic /format:list legado)
 *   - Matching puro do sinal ativo agents-state (`stateEntriesIndicateAlive`,
 *     issue #551) + wiring: registro fresco em `.senescal/agents-state.json`
 *     ancestral é detectado por `isSessionAlive` sem nenhum processo
 *   - Contrato: `isSessionAlive` é função, retorna booleano
 *   - Edge cases de input: path vazio / nulo → true (fail-safe)
 *   - Integração fraca: em ambiente sem `claude` rodando, deve retornar
 *     false OU true (se o detector falhar) — nunca throw.
 *
 * O comportamento cross-platform (CIM/wmic vs ps+/proc) é validado manual no smoke
 * (`senescal agent sync prune --dry-run`).
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import {
  AGENTS_STATE_SIGNAL_TTL_MS,
  isSessionAlive,
  processListContainsNeedle,
  stateEntriesIndicateAlive,
} from '../src/agent/lib/process-detect.mjs';

test('isSessionAlive: é função', () => {
  assert.equal(typeof isSessionAlive, 'function');
});

test('isSessionAlive: path nulo → true (fail-safe)', () => {
  assert.equal(isSessionAlive(null), true);
  assert.equal(isSessionAlive(undefined), true);
  assert.equal(isSessionAlive(''), true);
});

test('isSessionAlive: path inexistente não throw — retorna boolean', () => {
  // Caminho que não tem nenhum processo (altamente provável).
  const result = isSessionAlive('/tmp/this-path-does-not-exist-xyz-12345');
  assert.equal(typeof result, 'boolean');
});

test('processListContainsNeedle: é função pura exportada', () => {
  assert.equal(typeof processListContainsNeedle, 'function');
});

test('processListContainsNeedle: match exato em saída CIM (linhas de CommandLine)', () => {
  const cimOutput = [
    '"C:\\Program Files\\nodejs\\node.exe" C:\\Users\\matheus\\worktrees\\issue-513 --resume',
    'C:\\Program Files\\nodejs\\node.exe',
    'node.exe C:\\outra\\worktree',
  ].join('\r\n');
  assert.equal(
    processListContainsNeedle(cimOutput, 'C:/Users/matheus/worktrees/issue-513', { caseInsensitive: true }),
    true,
  );
});

test('processListContainsNeedle: match em saída wmic /format:list (legado)', () => {
  const wmicOutput = [
    'CommandLine=node.exe C:\\Users\\matheus\\worktrees\\issue-513 --foo',
    'ExecutablePath=C:\\Program Files\\nodejs\\node.exe',
    '',
    'CommandLine=node.exe C:\\outra\\worktree',
    'ExecutablePath=C:\\Program Files\\nodejs\\node.exe',
    '',
  ].join('\r\n');
  assert.equal(
    processListContainsNeedle(wmicOutput, 'C:/Users/matheus/worktrees/issue-513', { caseInsensitive: true }),
    true,
  );
});

test('processListContainsNeedle: case-insensitive (estilo win32) e barras invertidas no output', () => {
  const output = 'NODE.EXE C:\\Users\\MATHEUS\\WorkTrees\\ISSUE-513';
  assert.equal(
    processListContainsNeedle(output, 'c:/users/matheus/worktrees/issue-513', { caseInsensitive: true }),
    true,
  );
  // needle com barras invertidas também normaliza
  assert.equal(
    processListContainsNeedle(output, 'C:\\Users\\matheus\\worktrees\\issue-513', { caseInsensitive: true }),
    true,
  );
  // Sem a opção (default), o mesmo par NÃO casa: caso diverge.
  assert.equal(
    processListContainsNeedle(output, 'c:/users/matheus/worktrees/issue-513'),
    false,
  );
});

test('processListContainsNeedle: default é case-sensitive (semântica Unix)', () => {
  const output = 'claude /tmp/Foo/issue-x';
  // needle com caso divergente NÃO casa no default
  assert.equal(processListContainsNeedle(output, '/tmp/foo'), false);
  // needle com caso exato casa
  assert.equal(processListContainsNeedle(output, '/tmp/Foo'), true);
  assert.equal(processListContainsNeedle(output, '/tmp/Foo/issue-x'), true);
});

test('processListContainsNeedle: needle ausente → false; output/needle vazios → false', () => {
  const output = 'node.exe C:\\Users\\matheus\\worktrees\\issue-999';
  assert.equal(processListContainsNeedle(output, 'C:/Users/matheus/worktrees/issue-513'), false);
  assert.equal(processListContainsNeedle('', 'C:/qualquer/coisa'), false);
  assert.equal(processListContainsNeedle(null, 'C:/qualquer/coisa'), false);
  assert.equal(processListContainsNeedle(undefined, 'C:/qualquer/coisa'), false);
  assert.equal(processListContainsNeedle(output, ''), false);
  assert.equal(processListContainsNeedle(output, null), false);
});

test('isSessionAlive: retorna boolean sempre (não throw mesmo com paths esquisitos)', () => {
  const weirdPaths = [
    'caminho com espaço',
    'path/with/slashes',
    'path\\with\\backslashes',
    '/path/with/quotes"weird',
    '/path/with/$dollar',
  ];
  for (const p of weirdPaths) {
    const result = isSessionAlive(p);
    assert.equal(typeof result, 'boolean', `path ${p} não retornou boolean`);
  }
});

// ── Sinal ativo agents-state (issue #551, Caminho A) ─────────────────────────

const SIGNAL_NOW = Date.parse('2026-12-15T12:00:00.000Z');
const SIGNAL_WT = path.join(path.sep, 'repo', 'worktrees', 'issue-551');
const signalEntry = (over = {}) => ({
  session_id: 'sessao-1',
  worktree_path: SIGNAL_WT,
  last_heartbeat: new Date(SIGNAL_NOW - 1000).toISOString(),
  ...over,
});

test('stateEntriesIndicateAlive: é função pura exportada; TTL espelha o agents-state (24h)', () => {
  assert.equal(typeof stateEntriesIndicateAlive, 'function');
  assert.equal(AGENTS_STATE_SIGNAL_TTL_MS, 24 * 60 * 60 * 1000);
});

test('stateEntriesIndicateAlive: entrada fresca com path correspondente → true', () => {
  assert.equal(stateEntriesIndicateAlive([signalEntry()], SIGNAL_WT, SIGNAL_NOW), true);
  // `now` como relógio injetado (molde do store) também vale
  assert.equal(stateEntriesIndicateAlive([signalEntry()], SIGNAL_WT, () => SIGNAL_NOW), true);
});

test('stateEntriesIndicateAlive: heartbeat no limite do TTL → true; além → false', () => {
  const atCutoff = signalEntry({
    last_heartbeat: new Date(SIGNAL_NOW - AGENTS_STATE_SIGNAL_TTL_MS).toISOString(),
  });
  const pastCutoff = signalEntry({
    last_heartbeat: new Date(SIGNAL_NOW - AGENTS_STATE_SIGNAL_TTL_MS - 1).toISOString(),
  });
  assert.equal(stateEntriesIndicateAlive([atCutoff], SIGNAL_WT, SIGNAL_NOW), true);
  assert.equal(stateEntriesIndicateAlive([pastCutoff], SIGNAL_WT, SIGNAL_NOW), false);
});

test('stateEntriesIndicateAlive: outro path → false (não promove nem rebaixa)', () => {
  const other = signalEntry({ worktree_path: path.join(path.sep, 'repo', 'worktrees', 'issue-999') });
  assert.equal(stateEntriesIndicateAlive([other], SIGNAL_WT, SIGNAL_NOW), false);
  // uma entrada alheia não esconde uma correspondente na mesma lista
  assert.equal(stateEntriesIndicateAlive([other, signalEntry()], SIGNAL_WT, SIGNAL_NOW), true);
});

test('stateEntriesIndicateAlive: lista ausente/vazia/inválida → false (neutro)', () => {
  for (const entries of [undefined, null, [], 'lixo', 42, {}]) {
    assert.equal(stateEntriesIndicateAlive(entries, SIGNAL_WT, SIGNAL_NOW), false);
  }
  assert.equal(stateEntriesIndicateAlive([signalEntry()], '', SIGNAL_NOW), false);
  assert.equal(stateEntriesIndicateAlive([signalEntry()], null, SIGNAL_NOW), false);
});

test('stateEntriesIndicateAlive: heartbeat ilegível/ausente → false; fallback started_at só sem last_heartbeat', () => {
  assert.equal(
    stateEntriesIndicateAlive([signalEntry({ last_heartbeat: 'não-é-data' })], SIGNAL_WT, SIGNAL_NOW),
    false,
  );
  // last_heartbeat ilegível NÃO é salvo pelo fallback (espelho da sanitize do store)
  assert.equal(
    stateEntriesIndicateAlive(
      [signalEntry({ last_heartbeat: 'não-é-data', started_at: new Date(SIGNAL_NOW).toISOString() })],
      SIGNAL_WT,
      SIGNAL_NOW,
    ),
    false,
  );
  const legacy = signalEntry({ started_at: new Date(SIGNAL_NOW - 1000).toISOString() });
  delete legacy.last_heartbeat;
  assert.equal(stateEntriesIndicateAlive([legacy], SIGNAL_WT, SIGNAL_NOW), true);
});

test('stateEntriesIndicateAlive: shape podre é ignorado (sem session_id/worktree_path, não-objeto)', () => {
  const noId = signalEntry();
  delete noId.session_id;
  const idNotString = signalEntry({ session_id: 123 });
  const noPath = signalEntry({ worktree_path: null });
  for (const bad of [noId, idNotString, noPath, null, 'string', 42, []]) {
    assert.equal(stateEntriesIndicateAlive([bad], SIGNAL_WT, SIGNAL_NOW), false);
  }
});

test('stateEntriesIndicateAlive (F1): worktree_path não-string é ignorado, não aborta o .some(); wtPath não-string → false sem lançar', () => {
  const rotten = signalEntry({ worktree_path: 123 });
  const rottenObj = signalEntry({ worktree_path: {} });
  // Podres ANTES da válida: ignoradas, o loop continua e acha o sinal fresco.
  assert.equal(stateEntriesIndicateAlive([rotten, rottenObj, signalEntry()], SIGNAL_WT, SIGNAL_NOW), true);
  assert.equal(stateEntriesIndicateAlive([rotten], SIGNAL_WT, SIGNAL_NOW), false);
  for (const badWt of [123, {}, [], true]) {
    assert.equal(stateEntriesIndicateAlive([signalEntry()], badWt, SIGNAL_NOW), false);
  }
});

test('stateEntriesIndicateAlive: case do path só é ignorado no win32 (normPath, molde do resolver)', () => {
  const upper = signalEntry({ worktree_path: SIGNAL_WT.toUpperCase() });
  assert.equal(
    stateEntriesIndicateAlive([upper], SIGNAL_WT, SIGNAL_NOW),
    process.platform === 'win32',
  );
});

test('isSessionAlive (wiring #551): registro fresco no agents-state ancestral → true sem processo no argv', () => {
  // Estrutura real: main/.senescal/agents-state.json + worktree sob main
  // (.claude/worktrees/<x>) — nenhum processo carrega este path no argv.
  const main = fs.mkdtempSync(path.join(os.tmpdir(), 'senescal-551-'));
  try {
    const wt = path.join(main, '.claude', 'worktrees', 'sessao-x');
    fs.mkdirSync(path.join(main, '.senescal'), { recursive: true });
    fs.writeFileSync(
      path.join(main, '.senescal', 'agents-state.json'),
      JSON.stringify({
        agents: [
          {
            session_id: 'sessao-1',
            worktree_path: wt,
            last_heartbeat: new Date().toISOString(),
          },
        ],
      }),
      'utf-8',
    );
    assert.equal(isSessionAlive(wt), true);
  } finally {
    fs.rmSync(main, { recursive: true, force: true });
  }
});
