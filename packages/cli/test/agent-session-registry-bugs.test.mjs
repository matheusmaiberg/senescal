/**
 * Auditoria de bugs reais — session registry (session-registry.mjs /
 * sync/session.mjs) e agent state (state.mjs).
 *
 * Hipóteses verificadas (ver relatório da rodada):
 *  1. escrita concorrente: registry JÁ tem lock+tmp atômico (teste de
 *     concorrência entre processos deve PASSAR antes e depois); state NÃO
 *     tinha lock nem tmp por-processo → lost update / rename ENOENT.
 *  2. JSON corrompido/vazio/shape errado: degrada para vazio (ok), MAS
 *     entradas malformadas dentro do array envenenam o arquivo para sempre.
 *  3. sessões stale: TTL só era aplicado em register/assignRoundRobin;
 *     list()/isActive() (radar) acumulavam fantasmas indefinidamente.
 *  4. round-robin após remoção: sem colisão (Set de personas em uso).
 *  5. state sem cache: relê o arquivo a cada chamada (sem stale de leitura);
 *     âncora via mainWorktreePath com fallback documentado p/ root.
 *
 * Rodar: cd packages/cli && node --test test/agent-session-registry-bugs.test.mjs
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fsSync from 'node:fs';
import os from 'node:os';
import nodePath from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';

import {
  createSessionRegistry,
  sessionsFilePath,
  detectProvider,
} from '../src/agent/lib/session-registry.mjs';
import syncSessionCmd from '../src/agent/sync/session.mjs';
import {
  stateFilePath,
  readState,
  upsertAgentState,
  getAgentState,
  removeAgentState,
} from '../src/agent/lib/state.mjs';

const CLI_DIR = nodePath.resolve(nodePath.dirname(fileURLToPath(import.meta.url)), '..');
const REGISTRY_URL = pathToFileURL(nodePath.join(CLI_DIR, 'src/agent/lib/session-registry.mjs')).href;
const STATE_URL = pathToFileURL(nodePath.join(CLI_DIR, 'src/agent/lib/state.mjs')).href;
const noopLog = { info() {}, warn() {}, error() {}, success() {}, debug() {} };

function tmpRoot(prefix) {
  return fsSync.mkdtempSync(nodePath.join(os.tmpdir(), prefix));
}
function cleanup(dir) {
  try { fsSync.rmSync(dir, { recursive: true, force: true }); } catch { /* best-effort */ }
}
const CONFIG = {
  agents: {
    personas: {
      'role-a': { name: 'Alice', title: 'T', voice: 'v' },
      'role-b': { name: 'Bruno', title: 'T', voice: 'v' },
      'role-c': { name: 'Carla', title: 'T', voice: 'v' },
    },
  },
};
function makeCtx(root, extra = {}) {
  return {
    log: noopLog,
    paths: { root },
    config: CONFIG,
    env: {},
    args: { positional: [], flags: {}, dryRun: false },
    ...extra,
  };
}
function writeJson(file, data) {
  fsSync.mkdirSync(nodePath.dirname(file), { recursive: true });
  fsSync.writeFileSync(file, typeof data === 'string' ? data : JSON.stringify(data), 'utf-8');
}
const FRESH = '2026-01-01T00:00:00.000Z';
const fixedNow = () => Date.parse(FRESH);

// ── H3: stale ghosts no radar (list/isActive não podavam) ────────────────────

test('stale: list()/isActive() não devolvem sessão com heartbeat além do TTL (fantasma)', () => {
  const root = tmpRoot('bugs-stale-');
  try {
    let clock = Date.parse(FRESH);
    const reg = createSessionRegistry(root, CONFIG, { ttlMs: 60_000, now: () => clock });
    reg.register('velha');
    assert.equal(reg.list().length, 1);
    clock += 120_000; // além do TTL, ninguém registrou mais nada
    assert.deepEqual(reg.list(), [], 'list() (radar) deve esconder sessão stale, não só register podar');
    assert.equal(reg.isActive('velha'), false);
  } finally { cleanup(root); }
});

test('stale: plugin sync/session list não conta sessão morta como ativa', async () => {
  const root = tmpRoot('bugs-stale-plugin-');
  try {
    const iso = new Date(Date.now() - 48 * 60 * 60 * 1000).toISOString(); // 48h atrás (> TTL 24h default)
    writeJson(sessionsFilePath(root), {
      sessions: [{
        id: 'deadbeef-0000-0000-0000-000000000000', persona: 'role-a', persona_name: 'Alice',
        provider: 'anthropic', worktree_path: root, started_at: iso, last_heartbeat: iso,
      }],
    });
    const r = await syncSessionCmd.run(makeCtx(root, { args: { positional: ['list'], flags: {}, dryRun: false } }));
    assert.equal(r.ok, true);
    assert.equal(r.sessions.length, 0, JSON.stringify(r));
    assert.match(r.message, /Nenhuma sessão/);
  } finally { cleanup(root); }
});

// ── H2: entradas malformadas envenenam registry/state ────────────────────────

test('registry: entradas malformadas/duplicadas no array não bricam o arquivo', () => {
  const root = tmpRoot('bugs-poison-');
  try {
    writeJson(sessionsFilePath(root), {
      sessions: [
        null,
        'lixo',
        { persona: 'role-b', persona_name: 'SemId' }, // sem id
        { id: 'ok-1', persona: 'role-a', persona_name: 'Alice', provider: 'anthropic', worktree_path: null, started_at: FRESH, last_heartbeat: FRESH },
        { id: 'ok-1', persona: 'role-c', persona_name: 'Duplicada', provider: 'anthropic', worktree_path: null, started_at: FRESH, last_heartbeat: FRESH }, // id duplicado, outra persona
      ],
    });
    const reg = createSessionRegistry(root, CONFIG, { now: fixedNow });
    const listed = reg.list();
    assert.equal(listed.length, 1, `só a entrada válida deve sobreviver: ${JSON.stringify(listed)}`);
    assert.equal(listed[0].id, 'ok-1');
    const { persona, session } = reg.register('nova');
    assert.ok(session, 'register não pode falhar para sempre por culpa de entrada podre');
    assert.equal(persona.role, 'role-b', 'persona do duplicado fantasma não pode ficar bloqueada nem colidir');
    assert.equal(reg.list().length, 2);
  } finally { cleanup(root); }
});

test('registry: arquivo vazio (0 bytes) e shape array no topo degradam e voltam a aceitar register', () => {
  for (const [tag, content] of [['vazio', ''], ['array-topo', JSON.stringify([{ id: 'x' }])]]) {
    const root = tmpRoot(`bugs-shape-${tag}-`);
    try {
      writeJson(sessionsFilePath(root), content);
      const reg = createSessionRegistry(root, CONFIG, { now: fixedNow });
      assert.deepEqual(reg.list(), []);
      const { persona } = reg.register('s1');
      assert.equal(persona.role, 'role-a', tag);
    } finally { cleanup(root); }
  }
});

test('state: entradas malformadas em agents não lançam em get/upsert/remove (só válidas sobrevivem)', () => {
  const root = tmpRoot('bugs-state-poison-');
  try {
    const ctx = makeCtx(root);
    const hb = new Date().toISOString(); // fresco: sem timestamp legível a entrada expira no TTL (#509)
    writeJson(stateFilePath(ctx), {
      agents: [null, 'lixo', { persona: 'sem-id' }, { session_id: 's1', persona: 'implementor', last_heartbeat: hb }],
    });
    assert.deepEqual(readState(ctx).agents, [{ session_id: 's1', persona: 'implementor', last_heartbeat: hb }]);
    assert.equal(getAgentState(ctx, 's1').persona, 'implementor');
    upsertAgentState(ctx, { session_id: 's2', persona: 'pr-reviewer' });
    assert.equal(removeAgentState(ctx, 's1'), true);
    assert.deepEqual(readState(ctx).agents.map((a) => a.session_id), ['s2']);
  } finally { cleanup(root); }
});

test('state: arquivo vazio e array no topo degradam para { agents: [] } sem lançar', () => {
  for (const [tag, content] of [['vazio', ''], ['array', '[1,2]']]) {
    const root = tmpRoot(`bugs-state-shape-${tag}-`);
    try {
      const ctx = makeCtx(root);
      writeJson(stateFilePath(ctx), content);
      assert.deepEqual(readState(ctx), { agents: [] }, tag);
      upsertAgentState(ctx, { session_id: 's1' });
      assert.equal(readState(ctx).agents.length, 1, tag);
    } finally { cleanup(root); }
  }
});

test('sync/session list: entrada sem id não derruba o comando (slice em undefined)', async () => {
  const root = tmpRoot('bugs-plugin-malformed-');
  try {
    writeJson(sessionsFilePath(root), {
      sessions: [
        { persona: 'role-a', persona_name: 'SemId' },
        null,
        { id: 'abcd1234-valor', persona: 'role-a', persona_name: 'Alice', provider: 'anthropic', worktree_path: null, started_at: FRESH, last_heartbeat: new Date().toISOString() },
      ],
    });
    const r = await syncSessionCmd.run(makeCtx(root, { args: { positional: ['list'], flags: {}, dryRun: false } }));
    assert.equal(r.ok, true, JSON.stringify(r));
    assert.equal(r.sessions.length, 1);
  } finally { cleanup(root); }
});

// ── H1: concorrência real entre processos ────────────────────────────────────

function runChild(scriptPath, args) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [scriptPath, ...args], { cwd: CLI_DIR, stdio: ['ignore', 'pipe', 'pipe'] });
    let err = '';
    child.stderr.on('data', (d) => { err += d; });
    child.on('error', reject);
    child.on('close', (code) => (code === 0 ? resolve() : reject(new Error(`child ${scriptPath} exit ${code}: ${err}`))));
  });
}

test('concorrência registry: 3 processos registrando ao mesmo tempo — sem lost update nem colisão de persona', async () => {
  const root = tmpRoot('bugs-conc-reg-');
  const childDir = tmpRoot('bugs-conc-reg-child-');
  try {
    const personas = Array.from({ length: 30 }, (_, i) => `'role-${i}': { name: 'P${i}', preferred_provider: null }`).join(',');
    const script = `
      import { createSessionRegistry } from ${JSON.stringify(REGISTRY_URL)};
      const [root, prefix] = process.argv.slice(2);
      const config = { agents: { personas: { ${personas} } } };
      const reg = createSessionRegistry(root, config);
      for (let i = 0; i < 10; i++) {
        const { persona } = reg.register(prefix + '-' + i);
        if (!persona) throw new Error('sem persona para ' + prefix + '-' + i);
      }
    `;
    const scriptPath = nodePath.join(childDir, 'child.mjs');
    fsSync.writeFileSync(scriptPath, script, 'utf-8');
    await Promise.all(['a', 'b', 'c'].map((p) => runChild(scriptPath, [root, p])));
    const reg = createSessionRegistry(root, { agents: { personas: Object.fromEntries(Array.from({ length: 30 }, (_, i) => [`role-${i}`, { name: `P${i}` }])) } });
    const all = reg.list();
    assert.equal(all.length, 30, `ids: ${all.map((s) => s.id).sort().join(',')}`);
    assert.equal(new Set(all.map((s) => s.persona)).size, 30, 'personas distintas entre processos');
  } finally { cleanup(root); cleanup(childDir); }
});

test('concorrência state: 3 processos upsertando ao mesmo tempo — sem lost update nem erro de rename', async () => {
  const root = tmpRoot('bugs-conc-state-');
  const childDir = tmpRoot('bugs-conc-state-child-');
  try {
    const script = `
      import { upsertAgentState } from ${JSON.stringify(STATE_URL)};
      const [root, prefix] = process.argv.slice(2);
      const ctx = { log: { warn() {} }, paths: { root }, config: {}, args: { positional: [], flags: {} } };
      for (let i = 0; i < 15; i++) upsertAgentState(ctx, { session_id: prefix + '-' + i, persona: 'implementor' });
    `;
    const scriptPath = nodePath.join(childDir, 'child.mjs');
    fsSync.writeFileSync(scriptPath, script, 'utf-8');
    await Promise.all(['a', 'b', 'c'].map((p) => runChild(scriptPath, [root, p])));
    const ctx = makeCtx(root);
    const ids = readState(ctx).agents.map((a) => a.session_id).sort();
    assert.equal(ids.length, 45, `esperava 45 entradas, veio ${ids.length}: ${ids.join(',')}`);
  } finally { cleanup(root); cleanup(childDir); }
});

// ── H4/H5 descartadas (regressão: comportamento atual já está correto) ───────

test('round-robin após remoção: persona liberada é reusada sem colidir com viva', () => {
  const root = tmpRoot('bugs-rr-');
  try {
    const reg = createSessionRegistry(root, CONFIG, { now: fixedNow });
    const p1 = reg.register('s1').persona.role;
    const p2 = reg.register('s2').persona.role;
    reg.remove('s1');
    const p3 = reg.register('s3').persona.role;
    assert.equal(p3, p1, 'slot liberado volta ao pool');
    assert.notEqual(p3, p2, 'nunca a persona de sessão viva');
  } finally { cleanup(root); }
});

test('state sem cache: escrita externa no arquivo é relida na próxima chamada', () => {
  const root = tmpRoot('bugs-state-fresh-');
  try {
    const ctx = makeCtx(root);
    upsertAgentState(ctx, { session_id: 's1', active_issue: '#1' });
    writeJson(stateFilePath(ctx), { agents: [{ session_id: 's1', active_issue: '#999', last_heartbeat: new Date().toISOString() }] });
    assert.equal(getAgentState(ctx, 's1').active_issue, '#999', 'nenhum memo pode esconder a mudança');
  } finally { cleanup(root); }
});

// ── Outros bugs pequenos nos três arquivos ───────────────────────────────────

test('detectProvider(null) degrada para unknown em vez de lançar', () => {
  assert.equal(detectProvider(null), 'unknown');
  assert.equal(detectProvider(undefined), 'unknown');
});

test('provider hint: preferred_provider com capitalização diferente ainda casa', () => {
  const root = tmpRoot('bugs-hint-case-');
  try {
    const cfg = {
      agents: {
        personas: {
          'role-a': { name: 'Alice', preferred_provider: 'ZAI' },
          'role-b': { name: 'Bruno', preferred_provider: 'Anthropic' },
        },
      },
    };
    const reg = createSessionRegistry(root, cfg, { now: fixedNow });
    assert.equal(reg.register('s1', { provider: 'anthropic' }).persona.role, 'role-b');
  } finally { cleanup(root); }
});

test('sync/session register: session-id só com espaços é rejeitado (não registra lixo)', async () => {
  const root = tmpRoot('bugs-blank-id-');
  try {
    const ctx = makeCtx(root, { args: { positional: ['register', '   '], flags: {}, dryRun: false } });
    const r = await syncSessionCmd.run(ctx);
    assert.equal(r.ok, false, JSON.stringify(r));
    assert.equal(fsSync.existsSync(sessionsFilePath(root)), false, 'nada deve ser persistido');
  } finally { cleanup(root); }
});
