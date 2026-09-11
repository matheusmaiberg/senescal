/**
 * lib/run.mjs — Wrapper array-only para execucao de processos externos.
 *
 * Substitui execSync com string-shell em plugins de setup/build/wrangler.
 * Nao aceita shell; todos os argumentos devem vir como array.
 */

import { spawn, spawnSync } from 'node:child_process';
import nodePath from 'node:path';

const DEFAULT_TIMEOUT_MS = 60_000;

function shellEnv() {
  return { ...process.env, LC_ALL: 'C', LANG: 'C', LANGUAGE: 'C' };
}

const WIN_SHELL_COMMANDS = new Set([
  'pnpm', 'pnpx', 'npm', 'npx', 'yarn', 'corepack', 'bun', 'wrangler',
]);

/**
 * Node.js 24+ no Windows bloqueia spawn direto de .cmd/.bat (EINVAL).
 * Esta funcao envolve comandos shell conhecidos com `cmd /c`, garantindo
 * resolucao via PATH sem expor o processo a shell injection (argumentos
 * continuam separados; cmd /c os repassa).
 *
 * @param {string} program
 * @param {string[]} args
 * @returns {{ program: string, args: string[], shell: boolean }}
 */
export function resolveSpawn(program, args) {
  if (process.platform !== 'win32') return { program, args, shell: false };

  const ext = nodePath.extname(program).toLowerCase();
  const base = nodePath.basename(program, ext).toLowerCase();

  const needsCmd =
    WIN_SHELL_COMMANDS.has(base) ||
    WIN_SHELL_COMMANDS.has(program.toLowerCase()) ||
    ext === '.cmd' ||
    ext === '.bat' ||
    ext === '.ps1';

  if (needsCmd) {
    return { program: 'cmd', args: ['/c', program, ...args], shell: false };
  }

  return { program, args, shell: false };
}

/**
 * Executa um processo externo de forma sincrona.
 *
 * @param {string} program
 * @param {string[]} args
 * @param {{ cwd?: string, timeout?: number, input?: string, stdio?: import('node:child_process').StdioOptions }} [opts]
 * @returns {{ ok: boolean, stdout: string, stderr: string, status: number }}
 */
export function run(program, args, opts = {}) {
  const { cwd, timeout = DEFAULT_TIMEOUT_MS, input, stdio = ['pipe', 'pipe', 'pipe'] } = opts;
  const { program: resolvedProgram, args: resolvedArgs } = resolveSpawn(program, args);
  const result = spawnSync(resolvedProgram, resolvedArgs, {
    cwd,
    encoding: 'utf-8',
    timeout,
    input,
    stdio,
    env: shellEnv(),
  });

  if (result.error) {
    return {
      ok: false,
      stdout: '',
      stderr: result.error.message,
      status: 1,
    };
  }

  return {
    ok: result.status === 0,
    stdout: (result.stdout ?? '').trim(),
    stderr: (result.stderr ?? '').trim(),
    status: result.status ?? 1,
  };
}

/**
 * Executa um processo externo e retorna o stdout trimado.
 * Lanca em caso de erro.
 *
 * @param {string} program
 * @param {string[]} args
 * @param {{ cwd?: string, timeout?: number, input?: string }} [opts]
 * @returns {string}
 */
export function runOut(program, args, opts = {}) {
  const res = run(program, args, opts);
  if (!res.ok) {
    throw new Error(
      `${program} ${args.join(' ')} saiu com status ${res.status}` +
      (res.stderr ? `\n${res.stderr}` : '')
    );
  }
  return res.stdout;
}

/**
 * Executa um processo externo de forma assincrona.
 *
 * @param {string} program
 * @param {string[]} args
 * @param {{ cwd?: string, timeout?: number, input?: string }} [opts]
 * @returns {Promise<{ ok: boolean, stdout: string, stderr: string, status: number }>}
 */
export function runAsync(program, args, opts = {}) {
  const { cwd, timeout = DEFAULT_TIMEOUT_MS, input } = opts;
  const { program: resolvedProgram, args: resolvedArgs } = resolveSpawn(program, args);
  return new Promise((resolve) => {
    const child = spawn(resolvedProgram, resolvedArgs, {
      cwd,
      timeout,
      stdio: ['pipe', 'pipe', 'pipe'],
      env: shellEnv(),
    });

    let stdout = '';
    let stderr = '';
    child.stdout?.setEncoding('utf-8');
    child.stderr?.setEncoding('utf-8');
    child.stdout?.on('data', (d) => { stdout += d; });
    child.stderr?.on('data', (d) => { stderr += d; });

    if (input !== undefined) {
      child.stdin?.write(input);
      child.stdin?.end();
    }

    const cleanup = () => {
      child.stdout?.removeAllListeners();
      child.stderr?.removeAllListeners();
      child.removeAllListeners();
    };

    child.once('error', (err) => {
      cleanup();
      resolve({ ok: false, stdout: '', stderr: err.message, status: 1 });
    });

    child.once('close', (code) => {
      cleanup();
      resolve({
        ok: code === 0,
        stdout: stdout.trim(),
        stderr: stderr.trim(),
        status: code ?? 1,
      });
    });
  });
}
