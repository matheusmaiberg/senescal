/**
 * test/agent-state-store.test.mjs — agent/lib/state.mjs — AgentStateStore (TG-03, issue #173)
 *
 * Cobre: first run cria `.senescal/agents-state.json` vazio (AC-013),
 * fail-soft em JSON corrompido, upsert/remove/get por session_id, e a âncora
 * na worktree PRINCIPAL (mesmo racional de RAD-002 / mailbox.mjs).
 *
 * ISP: este módulo é testado isoladamente do resolver — nenhum destes testes
 * depende de git worktree list além do necessário para resolver a âncora.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fsSync from 'node:fs';
import os from 'node:os';
import nodePath from 'node:path';

import {
  stateFilePath,
  readState,
  writeState,
  upsertAgentState,
  removeAgentState,
  getAgentState,
  AGENTS_STATE_TTL_MS,
} from '../src/agent/lib/state.mjs';
import { worktreePath, registrySet } from '../src/agent/lib/worktree.mjs';
import { git } from '../src/lib/git.mjs';

const noopLog = { info() {}, warn() {}, error() {}, success() {}, debug() {} };

function tmpDir(prefix) {
  return fsSync.mkdtempSync(nodePath.join(os.tmpdir(), prefix));
}

function initRepo(dir) {
  git(['init', '-q'], { cwd: dir });
  git(['config', 'user.email', 'test@example.com'], { cwd: dir });
  git(['config', 'user.name', 'Test'], { cwd: dir });
  git(['config', 'commit.gpgsign', 'false'], { cwd: dir });
}

function repoOnMaster(prefix) {
  const root = tmpDir(prefix);
  initRepo(root);
  git(['checkout', '-q', '-b', 'master'], { cwd: root, allowFail: true });
  fsSync.writeFileSync(nodePath.join(root, 'a.txt'), 'hello', 'utf8');
  git(['add', 'a.txt'], { cwd: root });
  git(['commit', '-q', '-m', 'init'], { cwd: root });
  return root;
}

function makeCtx({ root, config = {} }) {
  return { log: noopLog, paths: { root }, config, args: { positional: [], flags: {}, dryRun: false } };
}

/** ISO fresco (dentro do TTL de 24h) — entradas sem timestamp legível expiram
 *  na leitura desde #509, então fixtures persistentes precisam de heartbeat. */
function freshIso(offsetMs = 0) {
  return new Date(Date.now() + offsetMs).toISOString();
}

/** Grava o arquivo CRU (sem passar pelo sanitize de writeState) — p/ plantar
 *  entradas stale/sem-timestamp/duplicadas como um arquivo legado real. */
function plantRawState(ctx, agents) {
  const file = stateFilePath(ctx);
  fsSync.mkdirSync(nodePath.dirname(file), { recursive: true });
  fsSync.writeFileSync(file, JSON.stringify({ agents }, null, 2) + '\n', 'utf-8');
  return file;
}

// ─── First run (AC-013) ─────────────────────────────────────────────────────

test('readState: first run — leitura PURA: devolve { agents: [] } SEM criar o arquivo', () => {
  const root = repoOnMaster('state-first-run-');
  try {
    const ctx = makeCtx({ root });
    const file = stateFilePath(ctx);
    assert.equal(fsSync.existsSync(file), false);

    const state = readState(ctx);
    assert.deepEqual(state, { agents: [] });
    assert.equal(fsSync.existsSync(file), false,
      'leitura NÃO deve persistir nada — comando read-only (agent check list) não pode escrever no worktree principal');
  } finally {
    fsSync.rmSync(root, { recursive: true, force: true });
  }
});

test('first write (AC-013): o arquivo nasce no primeiro upsertAgentState, não na leitura', () => {
  const root = repoOnMaster('state-first-write-');
  try {
    const ctx = makeCtx({ root });
    const file = stateFilePath(ctx);

    readState(ctx); // leitura antes do write continua sem criar nada
    assert.equal(fsSync.existsSync(file), false);

    const written = upsertAgentState(ctx, { session_id: 's1', persona: 'implementor' });
    assert.equal(fsSync.existsSync(file), true, 'primeiro write real deve criar o arquivo');
    // upsert sem heartbeat carimba last_heartbeat (#509 ciclo 2) — o arquivo cru
    // é exatamente a entrada retornada (session/persona + carimbo).
    assert.equal(written.persona, 'implementor');
    assert.equal(Number.isFinite(Date.parse(written.last_heartbeat)), true, 'upsert deve carimbar heartbeat legível');
    assert.deepEqual(
      JSON.parse(fsSync.readFileSync(file, 'utf-8')),
      { agents: [written] },
    );
  } finally {
    fsSync.rmSync(root, { recursive: true, force: true });
  }
});

test('readState: first run em chamadas sucessivas devolve instâncias INDEPENDENTES (sem estado compartilhado)', () => {
  const root = repoOnMaster('state-first-run-fresh-');
  try {
    const ctx = makeCtx({ root });
    const a = readState(ctx);
    a.agents.push({ session_id: 'mutado' });
    const b = readState(ctx);
    assert.deepEqual(b, { agents: [] }, 'mutação no retorno de uma leitura não pode vazar para a próxima');
  } finally {
    fsSync.rmSync(root, { recursive: true, force: true });
  }
});

test('readState: JSON corrompido degrada para { agents: [] } sem lançar', () => {
  const root = repoOnMaster('state-corrupt-');
  try {
    const ctx = makeCtx({ root });
    const file = stateFilePath(ctx);
    fsSync.mkdirSync(nodePath.dirname(file), { recursive: true });
    fsSync.writeFileSync(file, '{ nao é json valido', 'utf-8');

    let state;
    assert.doesNotThrow(() => { state = readState(ctx); });
    assert.deepEqual(state, { agents: [] });
  } finally {
    fsSync.rmSync(root, { recursive: true, force: true });
  }
});

test('readState: shape sem "agents" (array) degrada para { agents: [] }', () => {
  const root = repoOnMaster('state-bad-shape-');
  try {
    const ctx = makeCtx({ root });
    const file = stateFilePath(ctx);
    fsSync.mkdirSync(nodePath.dirname(file), { recursive: true });
    fsSync.writeFileSync(file, JSON.stringify({ foo: 'bar' }), 'utf-8');

    assert.deepEqual(readState(ctx), { agents: [] });
  } finally {
    fsSync.rmSync(root, { recursive: true, force: true });
  }
});

// ─── writeState / upsert / remove / get ─────────────────────────────────────

test('writeState + readState: round-trip preserva os dados', () => {
  const root = repoOnMaster('state-roundtrip-');
  try {
    const ctx = makeCtx({ root });
    const entry = { session_id: 's1', persona: 'implementor', last_heartbeat: freshIso() };
    writeState(ctx, { agents: [entry] });
    assert.deepEqual(readState(ctx), { agents: [entry] });
  } finally {
    fsSync.rmSync(root, { recursive: true, force: true });
  }
});

test('upsertAgentState: sem session_id lança', () => {
  const root = repoOnMaster('state-upsert-noid-');
  try {
    const ctx = makeCtx({ root });
    assert.throws(() => upsertAgentState(ctx, { persona: 'implementor' }));
  } finally {
    fsSync.rmSync(root, { recursive: true, force: true });
  }
});

test('upsertAgentState: insere nova entrada', () => {
  const root = repoOnMaster('state-upsert-insert-');
  try {
    const ctx = makeCtx({ root });
    const entry = upsertAgentState(ctx, {
      session_id: 's1', persona: 'implementor', worktree_path: '/repo/worktrees/x', active_issue: '#173',
      last_heartbeat: freshIso(),
    });
    assert.equal(entry.persona, 'implementor');
    assert.equal(readState(ctx).agents.length, 1);
  } finally {
    fsSync.rmSync(root, { recursive: true, force: true });
  }
});

test('upsertAgentState: atualiza (merge raso) entrada existente pelo session_id', () => {
  const root = repoOnMaster('state-upsert-update-');
  try {
    const ctx = makeCtx({ root });
    const hb = freshIso();
    upsertAgentState(ctx, { session_id: 's1', persona: 'implementor', active_issue: '#173', last_heartbeat: hb });
    const updated = upsertAgentState(ctx, { session_id: 's1', last_heartbeat: hb });

    assert.equal(updated.persona, 'implementor', 'campo não tocado deve ser preservado (merge, não substituição)');
    assert.equal(updated.active_issue, '#173');
    assert.equal(updated.last_heartbeat, hb);
    assert.equal(readState(ctx).agents.length, 1, 'update não deve duplicar a entrada');
  } finally {
    fsSync.rmSync(root, { recursive: true, force: true });
  }
});

test('getAgentState: null quando não existe; objeto quando existe', () => {
  const root = repoOnMaster('state-get-');
  try {
    const ctx = makeCtx({ root });
    assert.equal(getAgentState(ctx, 's1'), null);
    upsertAgentState(ctx, { session_id: 's1', persona: 'pr-reviewer', last_heartbeat: freshIso() });
    assert.equal(getAgentState(ctx, 's1').persona, 'pr-reviewer');
  } finally {
    fsSync.rmSync(root, { recursive: true, force: true });
  }
});

test('removeAgentState: remove entrada existente (true) e é no-op p/ inexistente (false)', () => {
  const root = repoOnMaster('state-remove-');
  try {
    const ctx = makeCtx({ root });
    upsertAgentState(ctx, { session_id: 's1', persona: 'implementor', last_heartbeat: freshIso() });
    upsertAgentState(ctx, { session_id: 's2', persona: 'pr-reviewer', last_heartbeat: freshIso() });

    assert.equal(removeAgentState(ctx, 's1'), true);
    assert.deepEqual(readState(ctx).agents.map((a) => a.session_id), ['s2']);
    assert.equal(removeAgentState(ctx, 's1'), false, 'segunda remoção da mesma sessão é no-op');
  } finally {
    fsSync.rmSync(root, { recursive: true, force: true });
  }
});

// ─── Âncora na worktree PRINCIPAL ───────────────────────────────────────────

test('stateFilePath: de dentro de uma worktree vinculada, resolve para o MESMO arquivo da principal', () => {
  const root = repoOnMaster('state-anchor-');
  try {
    const mainCtx = makeCtx({ root });
    git(['branch', '-q', 'agent/state-test'], { cwd: root });
    git(['worktree', 'add', '-q', worktreePath(mainCtx, 'state-test'), 'agent/state-test'], { cwd: root });
    registrySet(mainCtx, 'state-test', { path: worktreePath(mainCtx, 'state-test'), branch: 'agent/state-test', base: 'master' });

    const linkedCtx = makeCtx({ root: worktreePath(mainCtx, 'state-test') });
    assert.equal(nodePath.resolve(stateFilePath(linkedCtx)), nodePath.resolve(stateFilePath(mainCtx)));

    upsertAgentState(linkedCtx, { session_id: 'from-linked', persona: 'implementor', last_heartbeat: freshIso() });
    assert.equal(getAgentState(mainCtx, 'from-linked')?.persona, 'implementor');
  } finally {
    fsSync.rmSync(root, { recursive: true, force: true });
  }
});

// ─── Expiração por TTL (issue #509) ─────────────────────────────────────────
// Relógio injetado ({ now }) p/ testes determinísticos; instante-base fixo.
const TTL_NOW = Date.parse('2026-12-15T12:00:00.000Z');
const isoAt = (ms) => new Date(ms).toISOString();

test('TTL: dentro do TTL fica (inclusive no limite exato), fora sai; fallback started_at vale sem heartbeat', () => {
  const root = repoOnMaster('state-ttl-window-');
  try {
    const ctx = makeCtx({ root });
    plantRawState(ctx, [
      { session_id: 'fresca', last_heartbeat: isoAt(TTL_NOW - 60 * 60 * 1000) },
      { session_id: 'no-limite', last_heartbeat: isoAt(TTL_NOW - AGENTS_STATE_TTL_MS) },
      { session_id: 'stale', last_heartbeat: isoAt(TTL_NOW - AGENTS_STATE_TTL_MS - 1) },
      { session_id: 'started-fresca', started_at: isoAt(TTL_NOW - 60 * 60 * 1000) },
      { session_id: 'started-stale', started_at: isoAt(TTL_NOW - AGENTS_STATE_TTL_MS - 1) },
    ]);

    assert.deepEqual(
      readState(ctx, { now: TTL_NOW }).agents.map((a) => a.session_id),
      ['fresca', 'no-limite', 'started-fresca'],
      'beat >= cutoff fica (mesmo regime do _pruneStale do registry): limite exato entra, 1ms além sai',
    );
  } finally {
    fsSync.rmSync(root, { recursive: true, force: true });
  }
});

test('TTL: sem timestamp legível SAI — mesma decisão do _pruneStale do registry (NaN não é finito)', () => {
  const root = repoOnMaster('state-ttl-no-ts-');
  try {
    const ctx = makeCtx({ root });
    plantRawState(ctx, [
      { session_id: 'sem-ts', persona: 'implementor' },
      { session_id: 'hb-ilegivel', last_heartbeat: 'nao-e-data' },
      // ?? só cai p/ started_at em null/undefined: heartbeat ilegível não é salvo pelo fallback
      { session_id: 'hb-ilegivel-started-fresh', last_heartbeat: 'nao-e-data', started_at: isoAt(TTL_NOW) },
      { session_id: 'hb-null-started-fresh', last_heartbeat: null, started_at: isoAt(TTL_NOW) },
    ]);

    assert.deepEqual(
      readState(ctx, { now: TTL_NOW }).agents.map((a) => a.session_id),
      ['hb-null-started-fresh'],
      'ausente/ilegível ⇒ Date.parse NaN ⇒ fora (espelho de session-registry _pruneStale)',
    );
  } finally {
    fsSync.rmSync(root, { recursive: true, force: true });
  }
});

test('TTL + dedup: deduplica PRIMEIRO (última vence) e poda depois, sobre o heartbeat da vencedora', () => {
  const root = repoOnMaster('state-ttl-dedup-');
  try {
    const ctx = makeCtx({ root });
    const fresh = isoAt(TTL_NOW - 60 * 60 * 1000);
    const stale = isoAt(TTL_NOW - AGENTS_STATE_TTL_MS - 60 * 1000);
    plantRawState(ctx, [
      { session_id: 's1', persona: 'antiga-fresca', last_heartbeat: fresh },
      { session_id: 's1', persona: 'nova-stale', last_heartbeat: stale },
      { session_id: 's2', persona: 'antiga-stale', last_heartbeat: stale },
      { session_id: 's2', persona: 'nova-fresca', last_heartbeat: fresh },
    ]);

    assert.deepEqual(
      readState(ctx, { now: TTL_NOW }).agents,
      [{ session_id: 's2', persona: 'nova-fresca', last_heartbeat: fresh }],
      's1: vencedora (última) é stale ⇒ sai — podar durante a varredura manteria a antiga fresca, errando',
    );
  } finally {
    fsSync.rmSync(root, { recursive: true, force: true });
  }
});

test('TTL: leitura podada é PURA (disco intacto); o próximo write real purga fisicamente', () => {
  const root = repoOnMaster('state-ttl-pure-read-');
  try {
    const ctx = makeCtx({ root });
    const file = plantRawState(ctx, [
      { session_id: 'stale', last_heartbeat: freshIso(-AGENTS_STATE_TTL_MS - 60 * 1000) },
      { session_id: 'fresca', last_heartbeat: freshIso() },
    ]);

    assert.deepEqual(readState(ctx).agents.map((a) => a.session_id), ['fresca']);
    assert.deepEqual(
      JSON.parse(fsSync.readFileSync(file, 'utf-8')).agents.map((a) => a.session_id),
      ['stale', 'fresca'],
      'readState NÃO escreve: arquivo continua com a entrada podada até um write real',
    );

    upsertAgentState(ctx, { session_id: 'nova', last_heartbeat: freshIso() });
    assert.deepEqual(
      JSON.parse(fsSync.readFileSync(file, 'utf-8')).agents.map((a) => a.session_id),
      ['fresca', 'nova'],
      'upsert lê a view podada e regrava — stale some do disco nesse write',
    );
  } finally {
    fsSync.rmSync(root, { recursive: true, force: true });
  }
});

// ─── Carimbo de heartbeat no upsert (#509 ciclo 2) ──────────────────────────
// recordActiveIssue (issue-switch.mjs) grava via upsert SEM heartbeat; sem
// carimbo a entrada nasceria podável e sumiria do resolver na leitura seguinte.

test('upsert sem heartbeat: carimba last_heartbeat legível (opts.now injetado) e a entrada sobrevive ao read', () => {
  const root = repoOnMaster('state-stamp-insert-');
  try {
    const ctx = makeCtx({ root });
    const merged = upsertAgentState(
      ctx,
      { session_id: 's1', persona: 'implementor', worktree_path: '/repo/worktrees/x', active_issue: '#509' },
      {},
      { now: TTL_NOW },
    );

    assert.equal(merged.last_heartbeat, isoAt(TTL_NOW), 'carimbo usa o relógio injetado');
    const read = readState(ctx, { now: TTL_NOW });
    assert.deepEqual(read.agents.map((a) => a.session_id), ['s1'], 'entrada carimbada não expira na leitura');
    // ilegível idem: sobrescreve com o carimbo, não preserva lixo
    const restamped = upsertAgentState(ctx, { session_id: 's1', last_heartbeat: 'nao-e-data' }, {}, { now: TTL_NOW + 1000 });
    assert.equal(restamped.last_heartbeat, isoAt(TTL_NOW + 1000));
  } finally {
    fsSync.rmSync(root, { recursive: true, force: true });
  }
});

test('upsert COM heartbeat válido: preserva o valor do chamador (não sobrescreve com o relógio)', () => {
  const root = repoOnMaster('state-stamp-preserve-');
  try {
    const ctx = makeCtx({ root });
    const given = isoAt(TTL_NOW - 5 * 60 * 1000);
    const merged = upsertAgentState(ctx, { session_id: 's1', last_heartbeat: given }, {}, { now: TTL_NOW });

    assert.equal(merged.last_heartbeat, given);
    assert.equal(getAgentState(ctx, 's1', { now: TTL_NOW })?.last_heartbeat, given);
  } finally {
    fsSync.rmSync(root, { recursive: true, force: true });
  }
});
