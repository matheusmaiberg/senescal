/**
 * test/gh-write.test.mjs — escritas `gh api` que não mascaram o erro real.
 *
 * Contexto (incidente 2026-10-07): o GitHub devolveu 5xx com corpo vazio e o
 * `gh` imprimiu apenas "unexpected end of JSON input" (Go: json.Unmarshal de
 * corpo vazio em parseErrorResponse). Zero rede: `exec` é injetado.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import {
  parseIncluded,
  detectGhApiWrite,
  extractPayload,
  classifyAttempt,
  retryConfig,
  runGhApiWrite,
  withRecovery,
  GhApiError,
  toExpectedError,
} from '../src/github/lib/gh-write.mjs';
import { isTransientError } from '../src/github/lib/sh.mjs';
import { createSimpleIssue } from '../src/github/lib/issue-create.mjs';
import { makePluginErrorResponse } from '../src/_engine/runner.mjs';

const CFG = { retries: 3, baseMs: 0 };
const POST_ARGS = ['api', 'repos/o/r/issues/48/comments', '-X', 'POST', '-f', 'body=olá mundo'];

/** Saída do `gh api --include` para uma resposta HTTP. */
const http = (status, statusText, body = '', extraHeaders = '') =>
  `HTTP/2.0 ${status} ${statusText}\r\nContent-Type: application/json; charset=utf-8\r\n${extraHeaders}\r\n${body}`;

/** gh falhando como no incidente: status 500, corpo vazio, stderr opaco. */
const EMPTY_500 = { status: 1, stdout: http(500, 'Internal Server Error'), stderr: 'unexpected end of JSON input\n' };
const OK_COMMENT = { status: 0, stdout: http(201, 'Created', '{"id":7,"html_url":"https://x/7","body":"olá mundo"}'), stderr: '' };

/**
 * exec falso: roteia GET (verificação) para `onGet` e POST/etc. para a fila `writes`.
 * Registra todas as chamadas.
 */
function makeExec({ writes, onGet = () => ({ status: 0, stdout: '[]', stderr: '' }) }) {
  const calls = { write: 0, get: 0, all: [] };
  const queue = [...writes];
  const exec = (program, args) => {
    calls.all.push([program, ...args]);
    assert.equal(program, 'gh');
    if (args.includes('GET')) { calls.get++; return onGet(args); }
    calls.write++;
    return queue.length > 1 ? queue.shift() : queue[0];
  };
  return { exec, calls };
}

const run = (args, exec, extra = {}) => runGhApiWrite(args, { input: undefined }, { exec, sleep: () => {}, cfg: CFG, notify: () => {}, ...extra });

// ─── parsing / detecção ──────────────────────────────────────────────────────

test('parseIncluded: separa status, cabeçalhos e corpo (CRLF)', () => {
  const p = parseIncluded(http(201, 'Created', '{"a":1}', 'Retry-After: 3\r\n'));
  assert.equal(p.status, 201);
  assert.equal(p.statusText, 'Created');
  assert.equal(p.headers['retry-after'], '3');
  assert.equal(p.body, '{"a":1}');
});

test('parseIncluded: corpo vazio (5xx do incidente) e 204', () => {
  assert.equal(parseIncluded(http(500, 'Internal Server Error')).body, '');
  assert.equal(parseIncluded('HTTP/2.0 204 No Content\r\nX: y\r\n\r\n').status, 204);
  assert.equal(parseIncluded('{"sem":"cabecalho"}'), null);
});

test('detectGhApiWrite: reconhece escritas e ignora leituras/graphql', () => {
  assert.deepEqual(detectGhApiWrite(POST_ARGS), { method: 'POST', endpoint: 'repos/o/r/issues/48/comments' });
  assert.deepEqual(detectGhApiWrite(['api', '/repos/o/r/labels/x', '-X', 'DELETE']), { method: 'DELETE', endpoint: 'repos/o/r/labels/x' });
  assert.equal(detectGhApiWrite(['api', 'repos/o/r/pulls/1', '--method', 'PATCH', '-f', 'base=x']).method, 'PATCH');
  // gh assume POST quando há campos sem -X
  assert.equal(detectGhApiWrite(['api', 'repos/o/r/issues', '-f', 'title=x']).method, 'POST');
  // leituras
  assert.equal(detectGhApiWrite(['api', 'repos/o/r/issues', '-X', 'GET', '-f', 'per_page=100']), null);
  assert.equal(detectGhApiWrite(['api', 'user', '--jq', '.login']), null);
  assert.equal(detectGhApiWrite(['api', 'graphql', '--input', '-']), null);
  assert.equal(detectGhApiWrite(['pr', 'list']), null);
});

test('extractPayload: lê -f/-F e --input (JSON em stdin)', () => {
  assert.deepEqual(extractPayload(POST_ARGS), { body: 'olá mundo' });
  assert.deepEqual(extractPayload(['api', 'x', '--input', '-'], '{"head":"feat/a","base":"master"}'), { head: 'feat/a', base: 'master' });
});

test('retryConfig: default 3 retries / 1s; env sobrescreve; lixo cai no default', () => {
  assert.deepEqual(retryConfig({}), { retries: 3, baseMs: 1000 });
  assert.deepEqual(retryConfig({ PRISMANAGE_GH_RETRIES: '5', PRISMANAGE_GH_BACKOFF_MS: '10' }), { retries: 5, baseMs: 10 });
  assert.equal(retryConfig({ PRISMANAGE_GH_RETRIES: '0' }).retries, 0);
  assert.equal(retryConfig({ PRISMANAGE_GH_RETRIES: 'abc' }).retries, 3);
});

test('isTransientError (sh): "unexpected end of JSON input" agora é transiente; 4xx não', () => {
  assert.equal(isTransientError({ message: 'sh(gh api x) saiu com status 1\nstderr: unexpected end of JSON input' }), true);
  assert.equal(isTransientError({ message: 'remote: Internal Server Error' }), true);
  assert.equal(isTransientError({ message: 'gh: Not Found (HTTP 404)' }), false);
  assert.equal(isTransientError({ message: 'HTTP 422 Unprocessable Entity' }), false);
});

// ─── classificação ───────────────────────────────────────────────────────────

test('classifyAttempt: 500 de corpo vazio → transiente, status real recuperado dos cabeçalhos', () => {
  const c = classifyAttempt(EMPTY_500, 'POST');
  assert.equal(c.ok, false);
  assert.equal(c.transient, true);
  assert.equal(c.status, 500);
  assert.match(c.reason, /HTTP 500 Internal Server Error/);
  assert.match(c.reason, /resposta vazia/);
});

test('classifyAttempt: 422 não é transiente; 401/403/404 também não', () => {
  for (const s of [401, 403, 404, 422]) {
    const c = classifyAttempt({ status: 1, stdout: http(s, 'X', '{"message":"nope"}'), stderr: `gh: nope (HTTP ${s})` }, 'POST');
    assert.equal(c.transient, false, `HTTP ${s}`);
    assert.equal(c.status, s);
  }
});

test('classifyAttempt: 201 sem corpo em POST é falha ambígua (evita JSON.parse("") opaco)', () => {
  const c = classifyAttempt({ status: 0, stdout: http(201, 'Created'), stderr: '' }, 'POST');
  assert.equal(c.ok, false);
  assert.equal(c.transient, true);
  // mas DELETE/PUT com 204 vazio é sucesso
  assert.equal(classifyAttempt({ status: 0, stdout: 'HTTP/2.0 204 No Content\r\n\r\n', stderr: '' }, 'DELETE').ok, true);
});

// ─── runGhApiWrite ───────────────────────────────────────────────────────────

test('corpo vazio persistente → erro CLARO (não "unexpected end of JSON input") após 1+3 tentativas', () => {
  const { exec, calls } = makeExec({ writes: [EMPTY_500] });
  let err;
  try { run(POST_ARGS, exec); } catch (e) { err = e; }

  assert.ok(err instanceof GhApiError);
  assert.notEqual(err.message.split('\n')[0], 'unexpected end of JSON input');
  const head = err.message.split('\n')[0];
  assert.match(head, /gh api POST repos\/o\/r\/issues\/48\/comments falhou/);
  assert.match(head, /HTTP 500 Internal Server Error/);
  assert.match(head, /resposta vazia/);
  assert.match(err.message, /stderr: unexpected end of JSON input/, 'stderr original preservado como detalhe');
  assert.match(err.message, /tentativas: 4/);
  assert.equal(err.status, 500);
  assert.equal(err.transient, true);
  assert.equal(err.expected, true);
  assert.match(err.fixHint, /githubstatus\.com/);
  assert.match(err.fixHint, /transitória/);
  assert.equal(calls.write, 4, '1 tentativa + 3 retries');
});

test('5xx seguido de sucesso → retry e sucesso (corpo devolvido sem cabeçalhos)', () => {
  const { exec, calls } = makeExec({ writes: [EMPTY_500, EMPTY_500, OK_COMMENT] });
  const out = run(POST_ARGS, exec);
  assert.equal(JSON.parse(out).id, 7);
  assert.equal(calls.write, 3);
});

test('--include é acrescentado à chamada de escrita', () => {
  const { exec, calls } = makeExec({ writes: [OK_COMMENT] });
  run(POST_ARGS, exec);
  assert.ok(calls.all[0].includes('--include'));
});

test('POST que na verdade criou o recurso → NÃO duplica (verificação antes do retry)', () => {
  const created = { id: 99, body: 'olá mundo', html_url: 'https://x/99' };
  const { exec, calls } = makeExec({
    writes: [EMPTY_500],
    onGet: () => ({ status: 0, stdout: JSON.stringify([{ id: 1, body: 'outro' }, created]), stderr: '' }),
  });
  const out = run(POST_ARGS, exec);
  assert.equal(JSON.parse(out).id, 99, 'devolve o comentário já criado');
  assert.equal(calls.write, 1, 'só 1 POST — nenhuma duplicata');
  assert.equal(calls.get, 1);
});

test('comentário: verificação compara corpo (normaliza CRLF) e ignora comentários diferentes', () => {
  const { exec, calls } = makeExec({
    writes: [EMPTY_500, OK_COMMENT],
    onGet: () => ({ status: 0, stdout: JSON.stringify([{ id: 1, body: 'diferente' }]), stderr: '' }),
  });
  run(POST_ARGS, exec);
  assert.equal(calls.write, 2, 'não achou duplicata → reenviou');
});

test('PR via API: POST /pulls que já criou → devolve o PR da mesma head, sem 2º POST', () => {
  const args = ['api', 'repos/o/r/pulls', '-X', 'POST', '-f', 'head=feat/a', '-f', 'base=master', '-f', 'title=t'];
  const pr = { number: 5, html_url: 'https://github.com/o/r/pull/5', base: { ref: 'master' } };
  const { exec, calls } = makeExec({
    writes: [EMPTY_500],
    onGet: (a) => {
      assert.ok(a.includes('head=o:feat/a'), 'head qualificada com o owner');
      return { status: 0, stdout: JSON.stringify([pr]), stderr: '' };
    },
  });
  const out = run(args, exec);
  assert.equal(JSON.parse(out).number, 5);
  assert.equal(calls.write, 1);
});

test('PR via API com --input - (JSON em stdin) também é verificado', () => {
  const args = ['api', 'repos/o/r/pulls', '-X', 'POST', '--input', '-'];
  const pr = { number: 8, base: { ref: 'master' } };
  const { exec, calls } = makeExec({ writes: [EMPTY_500], onGet: () => ({ status: 0, stdout: JSON.stringify([pr]), stderr: '' }) });
  const out = runGhApiWrite(args, { input: JSON.stringify({ head: 'feat/b', base: 'master' }) }, { exec, sleep: () => {}, cfg: CFG, notify: () => {} });
  assert.equal(JSON.parse(out).number, 8);
  assert.equal(calls.write, 1);
});

test('4xx NÃO é retentado e o erro mostra status + corpo + dica', () => {
  const resp = { status: 1, stdout: http(422, 'Unprocessable Entity', '{"message":"Validation Failed","errors":[{"code":"already_exists"}]}'), stderr: 'gh: Validation Failed (HTTP 422)\n' };
  const { exec, calls } = makeExec({ writes: [resp] });
  let err;
  try { run(['api', 'repos/o/r/labels', '-X', 'POST', '-f', 'name=x'], exec); } catch (e) { err = e; }
  assert.equal(calls.write, 1, 'sem retry');
  assert.equal(err.status, 422);
  assert.equal(err.transient, false);
  assert.match(err.message, /HTTP 422/);
  assert.match(err.message, /already_exists/, 'corpo preservado (ensureLabel depende disso)');
  assert.match(err.fixHint, /validação|payload/i);
  assert.equal(calls.get, 0, 'não faz verificação em erro permanente');
});

test('PRISMANAGE_GH_RETRIES=0 (cfg.retries=0) → uma única tentativa', () => {
  const { exec, calls } = makeExec({ writes: [EMPTY_500] });
  assert.throws(() => run(POST_ARGS, exec, { cfg: { retries: 0, baseMs: 0 } }), GhApiError);
  assert.equal(calls.write, 1);
});

test('rate limit: 429 com Retry-After curto é retentado; longo falha rápido com a dica', () => {
  const short = { status: 1, stdout: http(429, 'Too Many Requests', '{"message":"secondary rate limit"}', 'Retry-After: 2\r\n'), stderr: 'gh: secondary rate limit (HTTP 429)' };
  const waits = [];
  const a = makeExec({ writes: [short, OK_COMMENT] });
  run(POST_ARGS, a.exec, { sleep: (ms) => waits.push(ms) });
  assert.equal(a.calls.write, 2);
  assert.ok(waits[0] >= 2000, 'respeita Retry-After');

  const long = { status: 1, stdout: http(429, 'Too Many Requests', '{"message":"rate"}', 'Retry-After: 120\r\n'), stderr: 'gh: rate (HTTP 429)' };
  const b = makeExec({ writes: [long] });
  let err;
  try { run(POST_ARGS, b.exec); } catch (e) { err = e; }
  assert.equal(b.calls.write, 1);
  assert.match(err.fixHint, /120s/);
});

test('DELETE repetido após falha ambígua: 404 = já removido → sucesso', () => {
  const nf = { status: 1, stdout: http(404, 'Not Found', '{"message":"Not Found"}'), stderr: 'gh: Not Found (HTTP 404)' };
  const { exec, calls } = makeExec({ writes: [EMPTY_500, nf] });
  assert.equal(run(['api', 'repos/o/r/git/refs/heads/x', '-X', 'DELETE'], exec), '');
  assert.equal(calls.write, 2);
  // 404 logo na 1ª tentativa continua sendo erro
  const first = makeExec({ writes: [nf] });
  assert.throws(() => run(['api', 'repos/o/r/git/refs/heads/x', '-X', 'DELETE'], first.exec), /HTTP 404/);
});

test('sem resposta HTTP (rede): erro de rede é transiente; erro lógico não', () => {
  const net = { status: 1, stdout: '', stderr: 'Post "https://api.github.com/x": dial tcp: lookup api.github.com: getaddrinfo ENOTFOUND' };
  const a = makeExec({ writes: [net, OK_COMMENT] });
  run(POST_ARGS, a.exec);
  assert.equal(a.calls.write, 2);

  const logic = { status: 1, stdout: '', stderr: 'unknown flag: --nope' };
  const b = makeExec({ writes: [logic] });
  assert.throws(() => run(POST_ARGS, b.exec));
  assert.equal(b.calls.write, 1);
});

test('gh antigo sem cabeçalhos mas "unexpected end of JSON input": ainda transiente (texto)', () => {
  const old = { status: 1, stdout: '', stderr: 'unexpected end of JSON input' };
  const { exec, calls } = makeExec({ writes: [old, OK_COMMENT] });
  run(POST_ARGS, exec);
  assert.equal(calls.write, 2);
});

// ─── withRecovery / toExpectedError / runner ─────────────────────────────────

test('withRecovery: backoff exponencial 1s/2s/4s e verify no final de falha transiente', () => {
  const waits = [];
  let verified = 0;
  assert.throws(() => withRecovery({
    run: () => { const e = new Error('HTTP 503'); e.transient = true; throw e; },
    verify: () => { verified++; return null; },
    cfg: { retries: 3, baseMs: 1000 },
    sleep: (ms) => waits.push(ms),
    notify: () => {},
  }), /HTTP 503/);
  assert.deepEqual(waits, [1000, 2000, 4000]);
  assert.equal(verified, 3 + 1, 'antes de cada retry (3) + uma última ao desistir');
});

test('toExpectedError: remove a linha de comando gigante e destaca o stderr do gh', () => {
  const e = toExpectedError('gh pr create', new Error('sh(gh pr create --title MUITO LONGO ...) saiu com status 1\nstderr: unexpected end of JSON input'), { retries: 3 });
  assert.ok(e instanceof GhApiError);
  assert.equal(e.message, 'gh pr create falhou: unexpected end of JSON input');
  assert.equal(e.transient, true);
  assert.match(e.fixHint, /githubstatus\.com/);
});

test('runner: erro esperado vira "✗ mensagem + Dica" (não "Erro não mapeado no plugin")', () => {
  const base = { domain: 'github', action: 'sync', subcommand: 'journal', retryCommand: 'x', startMs: Date.now(), dryRun: false };
  const err = new GhApiError('gh api POST repos/o/r/issues/1/comments falhou: HTTP 500\ntentativas: 4', { fixHint: 'tente depois' });
  const r = makePluginErrorResponse(err, base);
  assert.equal(r.unexpected, false);
  assert.equal(r.status, 'error');
  assert.match(r.results[0].message, /HTTP 500/);
  assert.equal(r.results[0].fix_hint, 'tente depois');
  assert.deepEqual(r.results[0].details, ['tentativas: 4']);

  const raw = makePluginErrorResponse(new Error('boom'), base);
  assert.equal(raw.unexpected, true);
  assert.equal(raw.results[0].message, 'Erro não mapeado no plugin');
});

// ─── P1-2: POST ambíguo sem verifier não retenta ─────────────────────────────

test('P1-2: POST genérico (sem verifier) com 500 de corpo vazio → exatamente 1 POST', () => {
  const args = ['api', 'repos/o/r/labels', '-X', 'POST', '-f', 'name=nova'];
  const { exec, calls } = makeExec({ writes: [EMPTY_500] });
  let err;
  try { run(args, exec); } catch (e) { err = e; }
  assert.ok(err instanceof GhApiError);
  assert.equal(calls.write, 1, 'não retenta às cegas (poderia duplicar)');
  assert.equal(err.transient, false);
  assert.match(err.fixHint, /sem verificador de idempotência/);
});

test('P1-2: POST genérico com 5xx COM corpo (inequívoco) ainda retenta', () => {
  const args = ['api', 'repos/o/r/labels', '-X', 'POST', '-f', 'name=nova'];
  const withBody = { status: 1, stdout: http(500, 'Internal Server Error', '{"message":"boom"}'), stderr: 'gh: boom (HTTP 500)' };
  const { exec, calls } = makeExec({ writes: [withBody, OK_COMMENT] });
  assert.equal(JSON.parse(run(args, exec)).id, 7);
  assert.equal(calls.write, 2);
});

test('P1-2: PATCH/DELETE genéricos seguem retentáveis em 500 de corpo vazio', () => {
  const p = makeExec({ writes: [EMPTY_500, OK_COMMENT] });
  run(['api', 'repos/o/r/labels/x', '-X', 'PATCH', '-f', 'name=y'], p.exec);
  assert.equal(p.calls.write, 2);
});

// ─── P1-3: rate-limit (429 sempre; 403 secondary; RA acima do teto) ──────────

test('P1-3: 429 sem Retry-After é transiente (backoff) e retenta', () => {
  const r429 = { status: 1, stdout: http(429, 'Too Many Requests', '{"message":"rate"}'), stderr: 'gh: rate (HTTP 429)' };
  assert.equal(classifyAttempt(r429, 'POST').transient, true);
  const { exec, calls } = makeExec({ writes: [r429, OK_COMMENT] });
  run(POST_ARGS, exec);
  assert.equal(calls.write, 2);
});

test('P1-3: 403 secondary rate limit sem Retry-After é transiente e retenta', () => {
  const r403 = { status: 1, stdout: http(403, 'Forbidden', '{"message":"You have exceeded a secondary rate limit"}'), stderr: 'gh: secondary rate limit (HTTP 403)' };
  const c = classifyAttempt(r403, 'POST');
  assert.equal(c.rateLimited, true);
  assert.equal(c.transient, true);
  const { exec, calls } = makeExec({ writes: [r403, OK_COMMENT] });
  run(POST_ARGS, exec);
  assert.equal(calls.write, 2);
});

test('P1-3: 429 com Retry-After acima do teto NÃO retenta; hint traz 120s e o reset', () => {
  const long = { status: 1, stdout: http(429, 'Too Many Requests', '{"message":"rate"}', 'Retry-After: 120\r\nX-RateLimit-Reset: 1893456000\r\n'), stderr: 'gh: rate (HTTP 429)' };
  const { exec, calls } = makeExec({ writes: [long] });
  let err;
  try { run(POST_ARGS, exec); } catch (e) { err = e; }
  assert.equal(calls.write, 1);
  assert.equal(err.transient, false);
  assert.match(err.fixHint, /120s/);
  assert.match(err.fixHint, /1893456000/);
  assert.match(err.fixHint, /reset/i);
});

// ─── P2-4: timeout/signal com verifier roda verify uma vez ───────────────────

test('P2-4: timeout (signal) com verifier → verify uma vez devolve o recurso já criado', () => {
  const created = { id: 99, body: 'olá mundo', html_url: 'https://x/99' };
  const timedOut = { status: null, stdout: '', stderr: '', signal: 'SIGTERM' };
  const { exec, calls } = makeExec({
    writes: [timedOut],
    onGet: () => ({ status: 0, stdout: JSON.stringify([created]), stderr: '' }),
  });
  const out = run(POST_ARGS, exec);
  assert.equal(JSON.parse(out).id, 99);
  assert.equal(calls.write, 1, 'sem 2º POST');
  assert.equal(calls.get, 1, 'verify rodou exatamente uma vez');
});

test('P2-4: timeout com verifier sem recurso → erro original, 1 POST e 1 verify', () => {
  const timedOut = { status: null, stdout: '', stderr: '', signal: 'SIGTERM' };
  const { exec, calls } = makeExec({ writes: [timedOut] });
  let err;
  try { run(POST_ARGS, exec); } catch (e) { err = e; }
  assert.ok(err instanceof GhApiError);
  assert.match(err.message, /terminado por sinal SIGTERM/);
  assert.equal(calls.write, 1);
  assert.equal(calls.get, 1);
});

test('P2-4: withRecovery genérico — erro de sinal roda verify uma vez ao desistir', () => {
  let verified = 0;
  let runs = 0;
  const out = withRecovery({
    run: () => { runs++; const e = new Error('sh(gh pr create) terminado por sinal SIGTERM (timeout 30000ms?)'); throw e; },
    verify: () => { verified++; return { value: 'https://github.com/o/r/pull/5' }; },
    cfg: CFG, sleep: () => {}, notify: () => {},
  });
  assert.equal(out, 'https://github.com/o/r/pull/5');
  assert.equal(runs, 1);
  assert.equal(verified, 1);
});

test('P2-4: createSimpleIssue com spawn ETIMEDOUT (shape real do sh) → 1 escrita + 1 verify, devolve a issue já criada', () => {
  // O shape real do erro de spawn do sh é `sh(gh): spawnSync gh ETIMEDOUT` —
  // isTransientError (usado pelo helper) classifica ETIMEDOUT como transiente,
  // então sem a checagem de timeout-like ANTES do retry haveria um 2º POST.
  const now = new Date().toISOString();
  let creates = 0;
  let lists = 0;
  const _sh = (_p, args) => {
    if (args[1] === 'list') { lists++; return JSON.stringify([{ url: 'https://github.com/o/r/issues/12', title: 'Bug: x', createdAt: now }]); }
    creates++;
    throw new Error('sh(gh): spawnSync gh ETIMEDOUT');
  };
  const r = createSimpleIssue({ title: 'Bug: x', body: 'b', cwd: '/r', _sh, _sleep: () => {}, _cfg: CFG, _notify: () => {} });
  assert.equal(r.number, 12);
  assert.equal(creates, 1, 'timeout-like sai do loop direto p/ o verify: sem 2º POST');
  assert.equal(lists, 1, 'verify rodou exatamente uma vez');
});

test('P2-4: createSimpleIssue com spawn ETIMEDOUT sem issue criada → 1 escrita + 1 verify e relança', () => {
  let creates = 0;
  let lists = 0;
  const _sh = (_p, args) => {
    if (args[1] === 'list') { lists++; return '[]'; }
    creates++;
    throw new Error('sh(gh): spawnSync gh ETIMEDOUT');
  };
  assert.throws(
    () => createSimpleIssue({ title: 'Bug: x', body: 'b', cwd: '/r', _sh, _sleep: () => {}, _cfg: CFG, _notify: () => {} }),
    /ETIMEDOUT/,
  );
  assert.equal(creates, 1, 'sem 2º POST em falha timeout-like');
  assert.equal(lists, 1, 'verify rodou exatamente uma vez antes de desistir');
});

// ─── P2-6 / rename de env ─────────────────────────────────────────────────────

test('P2-6/rename: SENESCAL_GH_* vence; legado PRISMANAGE_GH_* é fallback; backoff tem teto de 10000ms', () => {
  assert.equal(retryConfig({ SENESCAL_GH_BACKOFF_MS: '99999' }).baseMs, 10_000);
  assert.equal(retryConfig({ SENESCAL_GH_BACKOFF_MS: '5', PRISMANAGE_GH_BACKOFF_MS: '7' }).baseMs, 5);
  assert.equal(retryConfig({ PRISMANAGE_GH_BACKOFF_MS: '7' }).baseMs, 7);
  assert.equal(retryConfig({ SENESCAL_GH_RETRIES: '2', PRISMANAGE_GH_RETRIES: '9' }).retries, 2);
  assert.equal(retryConfig({ PRISMANAGE_GH_RETRIES: '9' }).retries, 9);
});

// ─── P3-7: extractPayload --input relativo contra cwd ────────────────────────

test('P3-7: extractPayload resolve --input relativo contra opts.cwd', () => {
  const dir = mkdtempSync(join(tmpdir(), 'gh-write-payload-'));
  try {
    writeFileSync(join(dir, 'payload.json'), '{"head":"feat/a","base":"master"}', 'utf-8');
    assert.deepEqual(
      extractPayload(['api', 'repos/o/r/pulls', '--input', 'payload.json'], undefined, dir),
      { head: 'feat/a', base: 'master' },
    );
    // sem cwd, o comportamento antigo (relativo ao process.cwd) é preservado (não lê)
    assert.deepEqual(extractPayload(['api', 'x', '--input', 'payload.json']), {});
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
