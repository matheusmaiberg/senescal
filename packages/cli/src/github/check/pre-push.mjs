/**
 * github/check/pre-push.mjs — Gate de qualidade pré-push.
 *
 * Comando: prismanage github check pre-push
 *
 * Disparado automaticamente pelo hook `packages/cli/hooks/pre-push.cjs` (que
 * descobre plugins com `when: ['pre-push']`). No monorepo do prismanage.ai
 * (detectado por `package.json#name === 'prismanage-monorepo'` na raiz do
 * repo) roda o pipeline fixo dos workspaces:
 *   - pnpm --filter prismanage lint
 *   - pnpm --filter prismanage test
 *   - pnpm --filter vscode exec tsc --noEmit
 *
 * Em qualquer OUTRO repo (consumidor do CLI) esses filtros de workspace não
 * existem — rodar o pipeline fixo falharia sempre. Em vez disso, o plano é
 * construído a partir do `package.json` da RAIZ do repo atual: roda
 * `pnpm run lint`/`pnpm run test` só se o script existir, e `tsc --noEmit` só
 * se houver `tsconfig.json`. Sem nenhum dos três → ok:true informativo (nada
 * para checar), nunca fail-closed por ausência de script.
 *
 * Fail-closed: se algum check CONFIGURADO não passar (crash/timeout/exit≠0),
 * o hook BLOQUEIA o push. Bypass pra emergências: `SKIP_PRE_PUSH=1 git push`
 * ou `git push --no-verify`.
 *
 * Read-only — não modifica nada.
 *
 * Issue #180 · #398 (Cluster 2: repo errado + ENOENT no Windows).
 */

import { spawn } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { resolveSpawn } from '../../lib/run.mjs';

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
    // Node no Windows não resolve .cmd/.bat via spawn direto (EINVAL/ENOENT);
    // pnpm é um shim .cmd — envolve com `cmd /c` só nesse caso (ver lib/run.mjs).
    const { program, args: resolvedArgs } = resolveSpawn(command, args);
    let child;
    try {
      child = spawn(program, resolvedArgs, { cwd, shell: false });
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

function readRootPackageJson(cwd) {
  try {
    return JSON.parse(readFileSync(path.join(cwd, 'package.json'), 'utf8'));
  } catch {
    return null;
  }
}

function hasScript(pkg, name) {
  return typeof pkg?.scripts?.[name] === 'string' && pkg.scripts[name].trim() !== '';
}

/**
 * É a raiz do monorepo prismanage.ai (não um repo consumidor)? Detecção
 * estrutural via `package.json#name` — não depende de `.prismanage/config.json`
 * (que é por-clone e pode estar vazio mesmo neste próprio repo).
 * @param {string} cwd
 * @returns {boolean}
 */
export function isPrismanageMonorepo(cwd) {
  return readRootPackageJson(cwd)?.name === 'prismanage-monorepo';
}

/**
 * Monta o plano de checks [name, command, args][] pro repo em `cwd`.
 * No monorepo do prismanage.ai: pipeline fixo dos workspaces (comportamento
 * histórico). Em qualquer outro repo: só os scripts que existem no
 * `package.json` da raiz (+ tsc se houver tsconfig.json) — nunca hardcoda
 * filtros de workspace que não existem lá.
 * @param {string} cwd
 * @param {{ monorepo?: boolean }} [opts] — override de detecção (testes)
 * @returns {Array<[string, string, string[]]>}
 */
export function planChecks(cwd, { monorepo = isPrismanageMonorepo(cwd) } = {}) {
  if (monorepo) {
    return [
      ['lint', 'pnpm', ['--filter', 'prismanage', 'lint']],
      ['test', 'pnpm', ['--filter', 'prismanage', 'test']],
      ['tsc (vscode)', 'pnpm', ['--filter', 'vscode', 'exec', 'tsc', '--noEmit']],
    ];
  }

  const pkg = readRootPackageJson(cwd);
  const plan = [];
  if (hasScript(pkg, 'lint')) plan.push(['lint', 'pnpm', ['run', 'lint']]);
  if (hasScript(pkg, 'test')) plan.push(['test', 'pnpm', ['run', 'test']]);
  if (existsSync(path.join(cwd, 'tsconfig.json'))) plan.push(['tsc', 'pnpm', ['exec', 'tsc', '--noEmit']]);
  return plan;
}

/** Os checks do plano, rodados em paralelo. Puro (recebe cwd). Testável sem IO real. */
export function runAllChecks(cwd, opts) {
  const plan = planChecks(cwd, opts);
  return Promise.all(plan.map(([name, command, args]) => runCheck(name, command, args, cwd)));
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

    if (results.length === 0) {
      return {
        ok: true,
        message: 'pre-push: nenhum script lint/test nem tsconfig.json na raiz do repo — nada para checar',
        details: [],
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
