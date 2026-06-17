/**
 * github/lib/sh.mjs — Único ponto de shell seguro
 *
 * Toda execução de processo externo no domínio github/ passa por aqui.
 * Aceita SOMENTE array de args — interpolação de string não existe.
 *
 * Camada 1 do plano de migração (PRD: docs/especificacoes/github-sync-refactor/prd.md).
 */

import { spawnSync, execSync } from 'node:child_process';

// ─── sh ───────────────────────────────────────────────────────────────────────

/**
 * Executa um processo externo de forma síncrona e retorna o stdout trimado.
 * Nunca aceita string de shell — apenas array de argumentos.
 *
 * @param {string}   program            — executável (ex.: 'git', 'gh', 'curl')
 * @param {string[]} args               — argumentos como array; nunca interpolação
 * @param {{ cwd?: string, timeout?: number }} [opts]
 * @returns {string}                    — stdout trimado
 * @throws {Error}                      — se o processo retornar status != 0
 */
export function sh(program, args, opts = {}) {
  const { cwd, timeout = 30000 } = opts;
  const result = spawnSync(program, args, {
    encoding: 'utf-8',
    cwd,
    timeout,
    stdio: ['pipe', 'pipe', 'pipe'],
  });

  if (result.error) {
    throw new Error(`sh(${program}): ${result.error.message}`);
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
 * @param {{ cwd?: string, timeout?: number }} [opts]
 * @returns {string}
 */
export const git = (args, opts) => sh('git', args, opts);

// ─── ghCli ────────────────────────────────────────────────────────────────────

/**
 * Wrapper tipado para gh (GitHub CLI).
 * Nomeado ghCli para evitar colisão com o módulo graphql que exporta getProjectId etc.
 *
 * @param {string[]} args
 * @param {{ cwd?: string, timeout?: number }} [opts]
 * @returns {string}
 */
export const ghCli = (args, opts) => sh('gh', args, opts);

// ─── getCurrentBranch ─────────────────────────────────────────────────────────

/**
 * Retorna o nome da branch atual usando spawnSync (sem interpolação).
 *
 * @param {string} repoRoot — caminho absoluto da raiz do repo
 * @returns {string}
 */
export function getCurrentBranch(repoRoot) {
  return git(['branch', '--show-current'], { cwd: repoRoot });
}

// ─── runSync ──────────────────────────────────────────────────────────────────

/**
 * Executa comando shell síncrono retornando stdout sem whitespace.
 * Aceita string de comando (para compatibilidade com chamadas legadas).
 *
 * @param {string} cmd
 * @param {{ cwd?: string }} [opts]
 * @returns {string}
 */
export function runSync(cmd, { cwd } = {}) {
  return execSync(cmd, { encoding: 'utf-8', cwd, timeout: 30000 }).trim();
}
