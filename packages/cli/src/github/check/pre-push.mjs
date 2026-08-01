/**
 * github/check/pre-push.mjs — Gate de qualidade pré-push.
 *
 * Comando: prismanage github check pre-push
 *
 * Disparado automaticamente pelo hook `packages/cli/hooks/pre-push.cjs` (que
 * descobre plugins com `when: ['pre-push']`). Roda em PARALELO:
 *   - pnpm --filter prismanage lint
 *   - pnpm --filter prismanage test
 *   - pnpm --filter vscode exec tsc --noEmit
 *
 * Fail-closed: se algum check não conseguir rodar (crash/timeout/env ausente),
 * o hook BLOQUEIA o push. Bypass pra emergências: `SKIP_PRE_PUSH=1 git push`
 * ou `git push --no-verify`.
 *
 * Read-only — não modifica nada.
 *
 * Issue #180.
 */

import { spawn } from 'node:child_process';

const TIMEOUT_MS = 300_000; // 5 min por check — tsc em codebase grande demora

/**
 * Roda UM check em subprocesso, retornando promise. Paralelizável (não bloqueia
 * o event loop, diferente de spawnSync). Trunca stdout/stderr a 500 chars pra
 * não inflar o JSON de saída do plugin.
 *
 * @param {string} name        — rótulo do check (lint/test/tsc)
 * @param {string} command     — binário (pnpm)
 * @param {string[]} args      — argumentos
 * @param {string} cwd         — working dir
 * @param {number} [timeoutMs] — timeout em ms (default: 5min)
 * @returns {Promise<{name, ok, elapsed, status, signal, error, stdout, stderr}>}
 */
export function runCheck(name, command, args, cwd, timeoutMs = TIMEOUT_MS) {
  return new Promise((resolve) => {
    const start = Date.now();
    let child;
    try {
      child = spawn(command, args, { cwd, shell: false });
    } catch (err) {
      return resolve({
        name, ok: false,
        elapsed: ((Date.now() - start) / 1000).toFixed(1),
        status: null, signal: null, error: err.message,
        stdout: '', stderr: '',
      });
    }

    let stdout = '';
    let stderr = '';
    let settled = false;
    const settle = (result) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(result);
    };

    child.stdout.on('data', (d) => { stdout += d.toString(); });
    child.stderr.on('data', (d) => { stderr += d.toString(); });

    const timer = setTimeout(() => {
      try { child.kill('SIGTERM'); } catch { /* kill best-effort: ignora se já morreu */ }
      settle({
        name, ok: false,
        elapsed: ((Date.now() - start) / 1000).toFixed(1),
        status: null, signal: 'SIGTERM', error: 'timeout',
        stdout: stdout.slice(-500), stderr: stderr.slice(-500),
      });
    }, timeoutMs);

    child.on('close', (code, signal) => {
      settle({
        name,
        ok: code === 0,
        elapsed: ((Date.now() - start) / 1000).toFixed(1),
        status: code, signal,
        stdout: stdout.slice(-500), stderr: stderr.slice(-500),
      });
    });

    child.on('error', (err) => {
      settle({
        name, ok: false,
        elapsed: ((Date.now() - start) / 1000).toFixed(1),
        status: null, signal: null, error: err.message,
        stdout: '', stderr: '',
      });
    });
  });
}

/** Os 3 checks rodados em paralelo. Puro (recebe cwd). Testável sem IO real. */
export function runAllChecks(cwd) {
  return Promise.all([
    runCheck('lint', 'pnpm', ['--filter', 'prismanage', 'lint'], cwd),
    runCheck('test', 'pnpm', ['--filter', 'prismanage', 'test'], cwd),
    runCheck('tsc (vscode)', 'pnpm', ['--filter', 'vscode', 'exec', 'tsc', '--noEmit'], cwd),
  ]);
}

export default {
  name: 'github-check-pre-push',
  description: 'Gate de qualidade pré-push — lint + test + tsc (vscode) em paralelo',
  severity: 'error',
  when: ['pre-push'],
  supports_dry_run: false,

  async run(ctx) {
    const { paths } = ctx;
    const cwd = paths.root;

    // Bypass por env — emergências (WIP, hotfix).
    if (process.env.SKIP_PRE_PUSH === '1') {
      return {
        ok: true,
        message: 'pre-push bypassed via SKIP_PRE_PUSH=1',
        details: ['bypass: SKIP_PRE_PUSH=1'],
      };
    }

    let results;
    try {
      results = await runAllChecks(cwd);
    } catch (err) {
      // Fail-closed: erro inesperado no orquestrador → bloqueia.
      return {
        ok: false,
        message: `pre-push: erro inesperado — ${err.message || err}`,
        details: ['fail-closed: pre-push não conseguiu rodar'],
        fix_hint: 'Rode os checks manualmente ou use SKIP_PRE_PUSH=1 pra bypass',
      };
    }

    const failed = results.filter((r) => !r.ok);
    const passed = results.filter((r) => r.ok);

    if (failed.length === 0) {
      return {
        ok: true,
        message: `pre-push: ${passed.length} check(s) OK`,
        details: results.map((r) => `✓ ${r.name} (${r.elapsed}s)`),
      };
    }

    // Fail-closed: algum check falhou (ou não rodou) → bloqueia.
    return {
      ok: false,
      message: `pre-push: ${failed.length}/${results.length} check(s) falharam (${failed.map((r) => r.name).join(', ')})`,
      details: results.map((r) => r.ok
        ? `✓ ${r.name} (${r.elapsed}s)`
        : `✗ ${r.name} (${r.elapsed}s)${r.error ? ` — ${r.error}` : ''}`),
      fix_hint: 'Fix the failing checks, or bypass with SKIP_PRE_PUSH=1 git push',
    };
  },
};
