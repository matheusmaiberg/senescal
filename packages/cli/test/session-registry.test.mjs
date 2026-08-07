/**
 * Testes do registry de sessões ativas + round-robin de personas (TG-16).
 *
 * Cobrem o contrato do port SessionRegistry via o adapter JsonFileSessionRegistry:
 *   - first-run: arquivo ausente ⇒ lista vazia (nunca lança); register cria o arquivo
 *   - round-robin: 3 sessões ⇒ 3 personas diferentes, sem colisão
 *   - remoção libera a persona para a próxima sessão
 *   - re-register do mesmo id é idempotente (mesma persona, reused)
 *   - provider hint prioriza persona com preferred_provider casando
 *   - detectProvider: ANTHROPIC_* ⇒ anthropic; baseUrl conhecida ⇒ id do provider
 *
 * Rodar: `cd packages/cli && node --test test/session-registry.test.mjs`
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fsSync from 'node:fs';
import os from 'node:os';
import nodePath from 'node:path';

import {
  ConfigPersonaSource,
  createSessionRegistry,
  sessionsFilePath,
  detectProvider,
} from '../src/agent/lib/session-registry.mjs';

function tmpRoot() {
  return fsSync.mkdtempSync(nodePath.join(os.tmpdir(), 'sess-reg-'));
}

/** Config mínimo no formato agents.personas do projeto (multi-projeto: nomes genéricos). */
const CONFIG = {
  agents: {
    personas: {
      'role-a': { name: 'Alice Prima', title: 'Coordenação', voice: 'v1' },
      'role-b': { name: 'Bruno Segundo', title: 'Execução', voice: 'v2' },
      'role-c': { name: 'Carla Terça', title: 'Planejamento', voice: 'v3' },
    },
  },
};

function makeRegistry(root, config = CONFIG, opts = {}) {
  return createSessionRegistry(root, config, opts);
}

// ─── PersonaSource (ISP) ─────────────────────────────────────────────────────

test('ConfigPersonaSource lista personas na ordem do config', () => {
  const src = new ConfigPersonaSource(CONFIG);
  const roles = src.list().map((p) => p.role);
  assert.deepEqual(roles, ['role-a', 'role-b', 'role-c']);
  assert.equal(src.list()[0].name, 'Alice Prima');
});

test('ConfigPersonaSource sem agents.personas devolve lista vazia (multi-projeto, sem hardcode)', () => {
  assert.deepEqual(new ConfigPersonaSource({}).list(), []);
  assert.deepEqual(new ConfigPersonaSource(null).list(), []);
});

// ─── First-run ───────────────────────────────────────────────────────────────

test('first-run: sessions.json ausente ⇒ list() vazio, isActive false (nunca lança)', () => {
  const root = tmpRoot();
  const reg = makeRegistry(root);
  assert.deepEqual(reg.list(), []);
  assert.equal(reg.isActive('nope'), false);
  assert.equal(fsSync.existsSync(sessionsFilePath(root)), false, 'list() não cria o arquivo');
});

test('first-run: primeiro register cria o arquivo com a sessão', () => {
  const root = tmpRoot();
  const reg = makeRegistry(root);
  const { session, persona } = reg.register('sess-1', { provider: 'anthropic' });
  assert.equal(persona.role, 'role-a', 'primeira persona da ordem do config');
  assert.equal(session.persona_name, 'Alice Prima');
  assert.ok(fsSync.existsSync(sessionsFilePath(root)), 'register cria o sessions.json');
  const onDisk = JSON.parse(fsSync.readFileSync(sessionsFilePath(root), 'utf-8'));
  assert.equal(onDisk.sessions.length, 1);
  assert.equal(onDisk.sessions[0].id, 'sess-1');
});

test('sessions.json corrompido degrada para vazio (nunca lança)', () => {
  const root = tmpRoot();
  fsSync.mkdirSync(nodePath.join(root, '.prismanage'), { recursive: true });
  fsSync.writeFileSync(sessionsFilePath(root), '{corrupt', 'utf-8');
  const reg = makeRegistry(root);
  assert.deepEqual(reg.list(), []);
  const { persona } = reg.register('sess-1');
  assert.equal(persona.role, 'role-a');
});

// ─── Round-robin ─────────────────────────────────────────────────────────────

test('round-robin: 3 sessões ⇒ 3 personas diferentes, sem colisão', () => {
  const root = tmpRoot();
  const reg = makeRegistry(root);
  const a = reg.register('sess-1').persona;
  const b = reg.register('sess-2').persona;
  const c = reg.register('sess-3').persona;
  const roles = [a.role, b.role, c.role];
  assert.deepEqual([...new Set(roles)].length, 3, 'personas distintas');
  assert.deepEqual(roles, ['role-a', 'role-b', 'role-c'], 'ordem do config');
  assert.equal(reg.list().length, 3);
});

test('round-robin: sem persona livre ⇒ register devolve nulls (fail-open, não lança)', () => {
  const root = tmpRoot();
  const reg = makeRegistry(root);
  reg.register('s1');
  reg.register('s2');
  reg.register('s3');
  const { session, persona } = reg.register('s4');
  assert.equal(session, null);
  assert.equal(persona, null);
  assert.equal(reg.list().length, 3, 's4 não entra no registry');
});

test('remoção libera a persona: próxima sessão herda o slot liberado', () => {
  const root = tmpRoot();
  const reg = makeRegistry(root);
  reg.register('s1'); // role-a
  reg.register('s2'); // role-b
  assert.equal(reg.remove('s1'), true);
  assert.equal(reg.isActive('s1'), false);
  const { persona } = reg.register('s3');
  assert.equal(persona.role, 'role-a', 's3 assume a persona liberada por s1');
  assert.equal(reg.remove('inexistente'), false);
});

test('re-register do mesmo id é idempotente: mesma persona, reused=true', () => {
  const root = tmpRoot();
  const reg = makeRegistry(root);
  const first = reg.register('s1');
  const again = reg.register('s1');
  assert.equal(again.reused, true);
  assert.equal(again.persona.role, first.persona.role);
  assert.equal(reg.list().length, 1, 'não duplica a sessão');
});

test('assignRoundRobin é read-only: consulta sem registrar', () => {
  const root = tmpRoot();
  const reg = makeRegistry(root);
  const p = reg.assignRoundRobin();
  assert.equal(p.role, 'role-a');
  assert.deepEqual(reg.list(), [], 'não registrou nada');
});

// ─── Provider hint ───────────────────────────────────────────────────────────

test('provider hint: persona livre com preferred_provider casando tem prioridade', () => {
  const root = tmpRoot();
  const cfg = {
    agents: {
      personas: {
        'role-a': { name: 'Alice', preferred_provider: 'zai' },
        'role-b': { name: 'Bruno', preferred_provider: 'anthropic' },
        'role-c': { name: 'Carla' },
      },
    },
  };
  const reg = makeRegistry(root, cfg);
  const { persona } = reg.register('s1', { provider: 'anthropic' });
  assert.equal(persona.role, 'role-b', 'pula role-a: preferred_provider=anthropic casa em role-b');
  // hint desconhecido/unknown cai na ordem do config
  const { persona: p2 } = reg.register('s2', { provider: 'unknown' });
  assert.equal(p2.role, 'role-a');
});

// ─── TTL (sessão morta sem Stop hook) ────────────────────────────────────────

test('TTL: sessão sem heartbeat dentro do prazo é varrida no próximo register', () => {
  const root = tmpRoot();
  let clock = Date.parse('2026-01-01T00:00:00Z');
  const reg = makeRegistry(root, CONFIG, { ttlMs: 60_000, now: () => clock });
  reg.register('velha'); // role-a
  clock += 120_000; // 2 min depois (TTL 1 min)
  const { persona } = reg.register('nova');
  assert.equal(persona.role, 'role-a', 'persona da sessão morta foi liberada');
  assert.equal(reg.isActive('velha'), false);
});

// ─── detectProvider ──────────────────────────────────────────────────────────

test('detectProvider: ANTHROPIC_API_KEY ⇒ anthropic; env limpa ⇒ unknown', () => {
  assert.equal(detectProvider({ ANTHROPIC_API_KEY: 'sk-x' }), 'anthropic');
  assert.equal(detectProvider({ PATH: '/usr/bin' }), 'unknown');
  assert.equal(detectProvider({ ANTHROPIC_MODEL: '' }), 'unknown', 'env vazia não conta');
});

test('detectProvider: ANTHROPIC_BASE_URL com CCR/porta 3456 ⇒ ccr; outro host ⇒ custom', () => {
  assert.equal(
    detectProvider({ ANTHROPIC_BASE_URL: 'http://127.0.0.1:3456/v1' }),
    'ccr',
  );
  assert.equal(
    detectProvider({ ANTHROPIC_BASE_URL: 'https://ccr.example.com/v1' }),
    'ccr',
  );
  assert.equal(
    detectProvider({ ANTHROPIC_BASE_URL: 'https://api.z.ai/api/anthropic' }),
    'custom',
  );
});

// ─── Degradação sob lock preso (review c1, issue #254) ──────────────────────
// `withFileLock` pode lançar (timeout esperando um lock que não vira órfão a
// tempo). `register()`/`remove()` prometem "fail-open, nunca lança" — o
// `lockOpts` do construtor existe só pra tornar esse caminho testável de
// forma rápida e determinística (timeoutMs pequeno), sem esperar os defaults
// de produção (15s).

test('register(): lock preso (não-órfão dentro da janela) -> degrada fail-open, nunca lança', () => {
  const root = tmpRoot();
  const reg = createSessionRegistry(root, CONFIG, {
    lockOpts: { timeoutMs: 30, staleMs: 60_000, retryDelayMs: 5 },
  });
  const lockPath = `${sessionsFilePath(root)}.lock`;
  fsSync.mkdirSync(nodePath.dirname(lockPath), { recursive: true });
  fsSync.writeFileSync(lockPath, ''); // simula lock preso por outro processo (não-órfão: mtime fresco)

  // Se withFileLock não fosse capturado, register() lançaria timeout aqui —
  // a própria chamada (sem try/catch do lado do teste) já prova o fail-open.
  const result = reg.register('sess-x');
  assert.deepEqual(result, { session: null, persona: null, reused: false });

  fsSync.rmSync(lockPath, { force: true });
});

test('remove(): lock preso -> degrada devolvendo false, nunca lança', () => {
  const root = tmpRoot();
  const reg = createSessionRegistry(root, CONFIG, {
    lockOpts: { timeoutMs: 30, staleMs: 60_000, retryDelayMs: 5 },
  });
  reg.register('sess-1'); // registra normalmente (lock livre nesse momento)

  const lockPath = `${sessionsFilePath(root)}.lock`;
  fsSync.writeFileSync(lockPath, '');

  assert.equal(reg.remove('sess-1'), false);

  fsSync.rmSync(lockPath, { force: true });
});
