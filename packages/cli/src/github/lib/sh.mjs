/**
 * github/lib/sh.mjs — Unico ponto de shell seguro
 *
 * Toda execucao de processo externo no dominio github/ passa por aqui.
 * Aceita SOMENTE array de args — interpolacao de string nao existe.
 *
 * Camada 1 do plano de migracao (PRD: docs/especificacoes/github-sync-refactor/prd.md).
 *
 * PRISMANAGE_PROFILE=1: loga cada spawn em stderr com duração e totaliza no fim.
 * Zero custo quando a var nao esta definida.
 */

import { spawn, spawnSync } from 'node:child_process';
import { memoizeSync } from '#lib/cache';

const DEFAULT_TIMEOUT_MS = 30_000;

// ─── profile ──────────────────────────────────────────────────────────────────

const PROFILE = process.env.PRISMANAGE_PROFILE === '1';

/** Acumulador de spawns para o sumário final. */
const _profileSpawns = [];

/**
 * Registra um spawn no acumulador de profile (só quando PRISMANAGE_PROFILE=1).
 * @param {string} program
 * @param {string[]} args
 * @param {number} durationMs
 */
function profileRecord(program, args, durationMs) {
  if (!PROFILE) return;
  const label = `${program} ${args.slice(0, 4).join(' ')}${args.length > 4 ? ' …' : ''}`;
  process.stderr.write(`[profile] ${label} ${durationMs}ms\n`);
  _profileSpawns.push(durationMs);
}

/**
 * Emite o sumário de profile no stderr.
 * Chamado automaticamente via process.on('exit') quando PROFILE está ativo.
 */
function profileSummary() {
  if (!PROFILE || _profileSpawns.length === 0) return;
  const total = _profileSpawns.reduce((s, v) => s + v, 0);
  process.stderr.write(`[profile] total: ${_profileSpawns.length} spawns, ${total}ms\n`);
}

if (PROFILE) {
  process.on('exit', profileSummary);
}

// ─── shell env ────────────────────────────────────────────────────────────────

/**
 * @param {NodeJS.ProcessEnv} [extra] — sobrescreve/adiciona vars só no processo filho
 *   (ex.: GH_TOKEN de uma persona). Nunca toca process.env do processo pai nem a
 *   sessão `gh auth login` salva. `extra` ausente é no-op — comportamento idêntico
 *   ao anterior (spread de `undefined` não adiciona chaves).
 */
function shellEnv(extra) {
  return { ...process.env, LC_ALL: 'C', LANG: 'C', LANGUAGE: 'C', ...extra };
}

// ─── sh ───────────────────────────────────────────────────────────────────────

/**
 * Executa um processo externo de forma sincrona e retorna o stdout trimado.
 * Nunca aceita string de shell — apenas array de argumentos.
 *
 * @param {string}   program            — executavel (ex.: 'git', 'gh', 'curl')
 * @param {string[]} args               — argumentos como array; nunca interpolacao
 * @param {{ cwd?: string, timeout?: number, input?: string, env?: NodeJS.ProcessEnv }} [opts]
 * @returns {string}                    — stdout trimado
 * @throws {Error}                      — se o processo retornar status != 0
 */
export function sh(program, args, opts = {}) {
  const { cwd, timeout = DEFAULT_TIMEOUT_MS, input, env } = opts;
  const t0 = PROFILE ? Date.now() : 0;
  const result = spawnSync(program, args, {
    encoding: 'utf-8',
    cwd,
    timeout,
    input,
    stdio: ['pipe', 'pipe', 'pipe'],
    env: shellEnv(env),
  });
  if (PROFILE) profileRecord(program, args, Date.now() - t0);

  if (result.error) {
    throw new Error(`sh(${program}): ${result.error.message}`);
  }
  if (result.signal) {
    throw new Error(`sh(${program} ${args.join(' ')}) terminado por sinal ${result.signal} (timeout ${timeout}ms?)`);
  }
  if (result.status !== 0) {
    const stderr = result.stderr?.trim() ?? '';
    const stdout = result.stdout?.trim() ?? '';
    throw new Error(
      `sh(${program} ${args.join(' ')}) saiu com status ${result.status}` +
      (stderr ? `\nstderr: ${stderr}` : '') +
      (stdout ? `\nstdout: ${stdout}` : '')
    );
  }

  return (result.stdout ?? '').trim();
}

// ─── git ──────────────────────────────────────────────────────────────────────

/**
 * Wrapper tipado para git.
 *
 * @param {string[]} args
 * @param {{ cwd?: string, timeout?: number, env?: NodeJS.ProcessEnv }} [opts]
 * @returns {string}
 */
export const git = (args, opts) => sh('git', args, opts);

// ─── ghCli ────────────────────────────────────────────────────────────────────

/**
 * Wrapper tipado para gh (GitHub CLI).
 * Nomeado ghCli para evitar colisao com o modulo graphql que exporta getProjectId etc.
 *
 * @param {string[]} args
 * @param {{ cwd?: string, timeout?: number, env?: NodeJS.ProcessEnv }} [opts]
 * @returns {string}
 */
export const ghCli = (args, opts) => sh('gh', args, opts);

// ─── getCurrentBranch ─────────────────────────────────────────────────────────

/**
 * Retorna o nome da branch atual usando spawnSync (sem interpolacao).
 * Cacheado por cwd para reduzir chamadas repetidas na mesma invocacao.
 *
 * @param {string} repoRoot — caminho absoluto da raiz do repo
 * @returns {string}
 */
export const getCurrentBranch = memoizeSync(function getCurrentBranch(repoRoot) {
  return git(['branch', '--show-current'], { cwd: repoRoot });
}, { ttlMs: 5000 });

// ─── async variants ───────────────────────────────────────────────────────────

/**
 * Executa um processo externo de forma assincrona e retorna o stdout trimado.
 * Permite paralelismo real de I/O quando combinado com Promise.all.
 *
 * @param {string}   program
 * @param {string[]} args
 * @param {{ cwd?: string, timeout?: number, input?: string, env?: NodeJS.ProcessEnv }} [opts]
 * @returns {Promise<string>}
 */
export function shAsync(program, args, opts = {}) {
  const { cwd, timeout = DEFAULT_TIMEOUT_MS, input, env } = opts;
  const t0 = PROFILE ? Date.now() : 0;
  return new Promise((resolve, reject) => {
    const child = spawn(program, args, {
      cwd,
      timeout,
      stdio: ['pipe', 'pipe', 'pipe'],
      env: shellEnv(env),
    });

    let stdout = '';
    let stderr = '';
    child.stdout?.setEncoding('utf-8');
    child.stderr?.setEncoding('utf-8');
    child.stdout?.on('data', (d) => { stdout += d; });
    child.stderr?.on('data', (d) => { stderr += d; });

    if (input !== undefined) {
      child.stdin?.write(input, (err) => {
        if (err) reject(new Error(`shAsync(${program}) stdin error: ${err.message}`));
      });
      child.stdin?.end();
    }

    const cleanup = () => {
      child.stdout?.removeAllListeners();
      child.stderr?.removeAllListeners();
      child.removeAllListeners();
    };

    child.once('error', (err) => {
      cleanup();
      reject(new Error(`shAsync(${program}): ${err.message}`));
    });

    child.once('close', (code, signal) => {
      cleanup();
      if (PROFILE) profileRecord(program, args, Date.now() - t0);
      if (signal) {
        reject(new Error(`shAsync(${program} ${args.join(' ')}) terminado por sinal ${signal} (timeout ${timeout}ms?)`));
      } else if (code !== 0) {
        reject(new Error(
          `shAsync(${program} ${args.join(' ')}) saiu com status ${code}` +
          (stderr ? `\nstderr: ${stderr.trim()}` : '') +
          (stdout ? `\nstdout: ${stdout.trim()}` : '')
        ));
      } else {
        resolve(stdout.trim());
      }
    });
  });
}

/**
 * Wrapper assincrono para git.
 * @param {string[]} args
 * @param {{ cwd?: string, timeout?: number, env?: NodeJS.ProcessEnv }} [opts]
 * @returns {Promise<string>}
 */
export const gitAsync = (args, opts) => shAsync('git', args, opts);

/**
 * Wrapper assincrono para gh (GitHub CLI).
 * @param {string[]} args
 * @param {{ cwd?: string, timeout?: number, input?: string, env?: NodeJS.ProcessEnv }} [opts]
 * @returns {Promise<string>}
 */
export const ghCliAsync = (args, opts) => shAsync('gh', args, opts);
