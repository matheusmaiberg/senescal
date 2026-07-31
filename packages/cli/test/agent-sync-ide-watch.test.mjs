/**
 * Testes do módulo ide-watch (L2 Watcher).
 *
 * Testa a lógica pura `tick()` com GitPort mock — sem disco/rede/processos.
 * Gate: cd packages/cli && node --test test/agent-sync-ide-watch.test.mjs
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { tick } from '../src/agent/sync/ide-watch.mjs';

// ─── Mocks ──────────────────────────────────────────────────────────────────

/**
 * Cria um GitPort mock com estado controlável.
 * @param {object} opts
 * @param {string} opts.ideSha — SHA do HEAD na worktree IDE.
 * @param {string} opts.remoteSha — SHA do origin/master.
 * @param {number} opts.behind — quantos commits atrás (para gitPort.behind).
 * @param {boolean} opts.ffMergeOk — se o ff-merge deve succeeding.
 * @param {boolean} opts.dirty — se a worktree está suja (para gitPort.isDirty).
 * @returns {object} { gitPort, calls }
 */
function makeMockGitPort(opts = {}) {
  const {
    ideSha = 'abc123',
    remoteSha = 'def456',
    behind = 0,
    ffMergeOk = true,
    dirty = false,
  } = opts;

  const calls = { fetch: [], sha: [], ffMerge: [], behindCalls: [], isDirtyCalls: [] };

  return {
    gitPort: {
      fetch(remote, branch) {
        calls.fetch.push({ remote, branch });
        return true;
      },
      sha(ref, cwd) {
        calls.sha.push({ ref, cwd });
        if (ref === 'HEAD') return ideSha;
        if (ref.startsWith('origin/')) return remoteSha;
        return null;
      },
      ffMerge(ref, cwd) {
        calls.ffMerge.push({ ref, cwd });
        return ffMergeOk;
      },
      behind(cwd, intb) {
        calls.behindCalls.push({ cwd, intb });
        return behind;
      },
      isDirty(cwd) {
        calls.isDirtyCalls.push({ cwd });
        return dirty;
      },
    },
    calls,
  };
}

// ─── Testes ─────────────────────────────────────────────────────────────────

describe('ide-watch tick()', () => {
  it('não faz merge quando SHAs são iguais (já no topo)', () => {
    const { gitPort, calls } = makeMockGitPort({
      ideSha: 'abc123',
      remoteSha: 'abc123', // mesmo SHA
    });

    const result = tick(gitPort, '/path/to/ide', 'master');

    assert.equal(result.updated, false);
    assert.equal(result.behind, 0);
    assert.equal(calls.fetch.length, 1);
    assert.equal(calls.fetch[0].remote, 'origin');
    assert.equal(calls.fetch[0].branch, 'master');
    assert.equal(calls.ffMerge.length, 0); // não tentou merge
    assert.equal(calls.behindCalls.length, 0); // não consultou behind (SHAs iguais)
    assert.equal(calls.isDirtyCalls.length, 0); // não consultou isDirty
  });

  it('fetch é chamado sempre', () => {
    const { gitPort, calls } = makeMockGitPort({
      ideSha: 'abc123',
      remoteSha: 'def456',
    });

    tick(gitPort, '/path/to/ide', 'master');

    assert.equal(calls.fetch.length, 1);
  });

  it('retorna updated=false se SHA não pode ser resolvido', () => {
    const gitPort = {
      fetch() { return true; },
      sha() { return null; }, // simula falha
      ffMerge() { return true; },
      behind() { return 0; },
      isDirty() { return false; },
    };

    const result = tick(gitPort, '/path/to/ide', 'master');

    assert.equal(result.updated, false);
    assert.equal(result.behind, 0);
  });

  it('compara SHAs corretamente (HEAD vs origin/<intb>)', () => {
    const { gitPort, calls } = makeMockGitPort({
      ideSha: 'abc123',
      remoteSha: 'def456',
    });

    tick(gitPort, '/path/to/ide', 'master');

    // Deve ter chamado sha('HEAD') e sha('origin/master')
    assert.ok(calls.sha.length >= 2);
    const headCall = calls.sha.find((c) => c.ref === 'HEAD');
    const originCall = calls.sha.find((c) => c.ref === 'origin/master');
    assert.ok(headCall, 'deve consultar HEAD');
    assert.ok(originCall, 'deve consultar origin/master');
  });

  it('faz ff-merge quando atrás e árvore limpa', () => {
    const { gitPort, calls } = makeMockGitPort({
      ideSha: 'abc123',
      remoteSha: 'def456',
      behind: 3,
      ffMergeOk: true,
      dirty: false,
    });

    const result = tick(gitPort, '/path/to/ide', 'master');

    assert.equal(result.updated, true);
    assert.equal(result.behind, 3);
    assert.equal(calls.ffMerge.length, 1);
    assert.equal(calls.ffMerge[0].ref, 'origin/master');
    assert.equal(calls.behindCalls.length, 1);
    assert.equal(calls.isDirtyCalls.length, 1);
  });

  it('NÃO faz ff-merge quando árvore está suja', () => {
    const { gitPort, calls } = makeMockGitPort({
      ideSha: 'abc123',
      remoteSha: 'def456',
      behind: 2,
      ffMergeOk: true,
      dirty: true, // árvore suja
    });

    const result = tick(gitPort, '/path/to/ide', 'master');

    assert.equal(result.updated, false);
    assert.equal(result.behind, 2);
    assert.equal(calls.ffMerge.length, 0); // não tentou merge
    assert.equal(calls.isDirtyCalls.length, 1);
  });

  it('retorna updated=false quando ff-merge falha', () => {
    const { gitPort, calls } = makeMockGitPort({
      ideSha: 'abc123',
      remoteSha: 'def456',
      behind: 1,
      ffMergeOk: false, // merge falhou
      dirty: false,
    });

    const result = tick(gitPort, '/path/to/ide', 'master');

    assert.equal(result.updated, false);
    assert.equal(result.behind, 1);
    assert.equal(calls.ffMerge.length, 1);
  });

  it('respeita integration branch customizada', () => {
    const { gitPort, calls } = makeMockGitPort({
      ideSha: 'abc123',
      remoteSha: 'def456',
      behind: 1,
    });

    tick(gitPort, '/path/to/ide', 'develop');

    assert.equal(calls.fetch[0].branch, 'develop');
    const originCall = calls.sha.find((c) => c.ref === 'origin/develop');
    assert.ok(originCall, 'deve consultar origin/develop');
  });
});

describe('ide-watch adapters', () => {
  it('defaultPidPort lê/escreve/remove PID file', async () => {
    const fs = await import('node:fs');
    const path = await import('node:path');
    const os = await import('node:os');
    const { defaultPidPort } = await import('../src/agent/sync/ide-watch.mjs');

    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ide-watch-test-'));
    const pidFile = path.join(tmpDir, 'test.pid');

    const pidPort = defaultPidPort(pidFile);

    // Escreve
    pidPort.writePid(12345);
    assert.ok(fs.existsSync(pidFile));

    // Lê
    const pid = pidPort.readPid();
    assert.equal(pid, 12345);

    // Remove
    pidPort.removePid();
    assert.ok(!fs.existsSync(pidFile));

    // Lê após remover
    const pidAfter = pidPort.readPid();
    assert.equal(pidAfter, null);

    // Cleanup
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('defaultPidPort readPid retorna null para arquivo inválido', async () => {
    const fs = await import('node:fs');
    const path = await import('node:path');
    const os = await import('node:os');
    const { defaultPidPort } = await import('../src/agent/sync/ide-watch.mjs');

    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ide-watch-test-'));
    const pidFile = path.join(tmpDir, 'test.pid');

    fs.writeFileSync(pidFile, 'invalid-pid', 'utf-8');

    const pidPort = defaultPidPort(pidFile);
    const pid = pidPort.readPid();
    assert.equal(pid, null);

    // Cleanup
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('defaultPidPort readPid retorna null para arquivo inexistente', async () => {
    const path = await import('node:path');
    const os = await import('node:os');
    const { defaultPidPort } = await import('../src/agent/sync/ide-watch.mjs');

    const tmpDir = os.tmpdir();
    const pidFile = path.join(tmpDir, 'nonexistent-pid-file.pid');

    const pidPort = defaultPidPort(pidFile);
    const pid = pidPort.readPid();
    assert.equal(pid, null);
  });

  it('defaultLogPort escreve em stderr', async () => {
    const { defaultLogPort } = await import('../src/agent/sync/ide-watch.mjs');
    const logPort = defaultLogPort(true); // quiet=true → não escreve

    // Testa que o adapter existe e tem os métodos
    assert.equal(typeof logPort.log, 'function');
    assert.equal(typeof logPort.error, 'function');

    // Com quiet=true, não deve lançar
    logPort.log('test message');
    logPort.error('test error');
  });

  it('fileLogPort escreve em arquivo', async () => {
    const fs = await import('node:fs');
    const path = await import('node:path');
    const os = await import('node:os');
    const { fileLogPort } = await import('../src/agent/sync/ide-watch.mjs');

    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ide-watch-test-'));
    const logFile = path.join(tmpDir, 'test.log');

    const logPort = fileLogPort(logFile);
    logPort.log('test message');
    logPort.error('test error');

    const content = fs.readFileSync(logFile, 'utf-8');
    assert.ok(content.includes('test message'));
    assert.ok(content.includes('test error'));
    assert.ok(content.includes('ERROR:'));

    // Cleanup
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });
});
