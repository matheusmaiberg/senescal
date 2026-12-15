/**
 * github/lib/sh.mjs — Unico ponto de shell seguro
 *
 * Toda execucao de processo externo no dominio github/ passa por aqui.
 * Aceita SOMENTE array de args — interpolacao de string nao existe.
 *
 * Camada 1 do plano de migracao (PRD: docs/especificacoes/github-sync-refactor/prd.md).
 *
 * SENESCAL_PROFILE=1: loga cada spawn em stderr com duração e totaliza no fim.
 * Zero custo quando a var nao esta definida.
 */

import { spawn, spawnSync } from 'node:child_process';
import { memoizeSync } from '#lib/cache';
import { TRANSIENT_TEXT_RE, detectGhApiWrite, runGhApiWrite } from './gh-write.mjs';

const DEFAULT_TIMEOUT_MS = 30_000;

/**
 * `git push` pode disparar hooks locais pre-push pesados (lint/build/test) nos
 * repos consumidores — timeout maior que o default para não abortar um push
 * legítimo que só está esperando o hook terminar. Ver issue
 * groufy/fimdatrilha.com.br#793 (~101s de pre-push > 30s de DEFAULT_TIMEOUT_MS
 * levou a ETIMEDOUT classificado como transiente, com retry 3x igualmente
 * insuficiente).
 */
export const PUSH_TIMEOUT_MS = 180_000;

// ─── profile ──────────────────────────────────────────────────────────────────

const PROFILE = process.env.SENESCAL_PROFILE === '1';

/** Acumulador de spawns para o sumário final. */
const _profileSpawns = [];

/**
 * Registra um spawn no acumulador de profile (só quando SENESCAL_PROFILE=1).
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

// ─── transient retry ──────────────────────────────────────────────────────────

const MAX_TRANSIENT_ATTEMPTS = 3;
const TRANSIENT_BACKOFF_MS = [400, 1200]; // espera entre tentativa 1→2 e 2→3

/**
 * Detecta erros transientes que merecem retry automático: HTTP 5xx do GitHub
 * (incl. a "Unicorn page" que o gh devolve nos endpoints de labels) e falhas de
 * rede. Erros 4xx e falhas lógicas NÃO são transientes — propagam imediatamente.
 *
 * GitHub ocasionalmente devolve 503 nos endpoints de labels; o gh transforma a
 * página HTML em `invalid character '<'` (decode de JSON). Sem retry isso
 * derruba `sync state` com o opaco "Erro não mapeado no plugin" (issue #144).
 *
 * Timeout do spawn (signal) é deliberadamente excluído: raramente se recupera
 * rápido e multiplicaria a espera (30s × 3).
 *
 * @param {Error|{message?: string}} err
 * @returns {boolean}
 */
export function isTransientError(err) {
  const m = String(err?.message ?? '');
  // Fonte única dos padrões: gh-write.mjs (inclui o "unexpected end of JSON
  // input" que o gh emite ao decodificar um 5xx de corpo vazio).
  return TRANSIENT_TEXT_RE.test(m);
}

function backoffMs(attempt) {
  return TRANSIENT_BACKOFF_MS[attempt - 1] ?? 1000;
}

/**
 * Backoff síncrono. `sh` já é totalmente bloqueante (spawnSync congela o event
 * loop), então bloquear a thread por mais alguns ms é consistente com o contrato
 * síncrono — não introduz uma nova espécie de espera. Atomics.wait é a forma
 * canônica de dormir sincronamente em Node sem spinner de CPU. Fallback
 * imediato (sem delay) se SharedArrayBuffer/Atomics não existirem no ambiente.
 */
function sleepSync(ms) {
  try {
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
  } catch {
    /* sem Atomics disponível: retry imediato — melhor que nada */
  }
}

function sleepAsync(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

/** Avisa no stderr a cada retry (raro; explica latência extra num outage). */
function retryNotice(program, args, attempt, err, total = MAX_TRANSIENT_ATTEMPTS) {
  const firstLine = String(err?.message ?? '').split('\n')[0].slice(0, 100);
  const label = `${program} ${args.slice(0, 3).join(' ')}`.slice(0, 60);
  process.stderr.write(`[sh] erro transitório em \`${label}\` (${firstLine}); retry ${attempt + 1}/${total}…\n`);
}

// ─── sh ───────────────────────────────────────────────────────────────────────

/**
 * Executa um processo externo de forma sincrona e retorna o stdout trimado.
 * Nunca aceita string de shell — apenas array de argumentos.
 *
 * @param {string}   program            — executavel (ex.: 'git', 'gh', 'curl')
 * @param {string[]} args               — argumentos como array; nunca interpolacao
 * @param {{ cwd?: string, timeout?: number, input?: string, env?: NodeJS.ProcessEnv, maxAttempts?: number }} [opts]
 *   maxAttempts (default 3) — 1 desliga o retry transiente interno (caller com recuperação própria).
 * @returns {string}                    — stdout trimado
 * @throws {Error}                      — se o processo retornar status != 0
 */
export function sh(program, args, opts = {}) {
  // Escritas `gh api -X POST|PATCH|PUT|DELETE`: ponto único com diagnóstico
  // claro, retry e verificação de idempotência (ver gh-write.mjs).
  if (program === 'gh' && detectGhApiWrite(args)) {
    return runGhApiWrite(args, opts, { exec: execOnce, sleep: sleepSync });
  }

  const { cwd, timeout = DEFAULT_TIMEOUT_MS, input, env, maxAttempts = MAX_TRANSIENT_ATTEMPTS } = opts;
  let lastErr;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    const t0 = PROFILE ? Date.now() : 0;
    const result = execOnce(program, args, { cwd, timeout, input, env });
    if (PROFILE) profileRecord(program, args, Date.now() - t0);

    if (result.error) {
      lastErr = new Error(`sh(${program}): ${result.error.message}`);
    } else if (result.signal) {
      lastErr = new Error(`sh(${program} ${args.join(' ')}) terminado por sinal ${result.signal} (timeout ${timeout}ms?)`);
    } else if (result.status !== 0) {
      const stderr = result.stderr?.trim() ?? '';
      const stdout = result.stdout?.trim() ?? '';
      lastErr = new Error(
        `sh(${program} ${args.join(' ')}) saiu com status ${result.status}` +
        (stderr ? `\nstderr: ${stderr}` : '') +
        (stdout ? `\nstdout: ${stdout}` : '')
      );
    } else {
      return (result.stdout ?? '').trim();
    }

    // Não-transiente (4xx, falha lógica, signal) ou última tentativa: propaga.
    // A mensagem de erro é byte-idêntica à versão sem retry.
    if (attempt === maxAttempts || !isTransientError(lastErr)) throw lastErr;
    retryNotice(program, args, attempt, lastErr);
    sleepSync(backoffMs(attempt));
  }
  throw lastErr;
}

/**
 * Uma única execução síncrona, SEM retry nem interpretação — devolve o resultado
 * cru do spawnSync (status/stdout/stderr/error/signal). Primitivo reutilizado
 * por `sh` e pelos módulos de recuperação (gh-write, git-push).
 *
 * @param {string} program
 * @param {string[]} args
 * @param {{ cwd?: string, timeout?: number, input?: string, env?: NodeJS.ProcessEnv }} [opts]
 * @returns {{ status: number|null, stdout: string, stderr: string, error?: Error, signal?: string|null }}
 */
export function execOnce(program, args, opts = {}) {
  const { cwd, timeout = DEFAULT_TIMEOUT_MS, input, env } = opts;
  const r = spawnSync(program, args, {
    encoding: 'utf-8',
    cwd,
    timeout,
    input,
    stdio: ['pipe', 'pipe', 'pipe'],
    env: shellEnv(env),
  });
  return { status: r.status, stdout: r.stdout ?? '', stderr: r.stderr ?? '', error: r.error, signal: r.signal };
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
  const { cwd, timeout = DEFAULT_TIMEOUT_MS, input, env, maxAttempts = MAX_TRANSIENT_ATTEMPTS } = opts;
  return (async () => {
    let lastErr;
    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      try {
        return await spawnOnceAsync(program, args, { cwd, timeout, input, env });
      } catch (err) {
        lastErr = err;
        if (attempt === maxAttempts || !isTransientError(err)) throw err;
        retryNotice(program, args, attempt, err, maxAttempts);
        await sleepAsync(backoffMs(attempt));
      }
    }
    throw lastErr;
  })();
}

/**
 * Spawn único (uma tentativa) — o corpo que era `shAsync` antes do retry.
 * Extraído para que `shAsync` possa envolvê-lo num loop de retry transiente
 * preservando byte-a-byte o formato de erro e o perfil de cada tentativa.
 */
function spawnOnceAsync(program, args, { cwd, timeout, input, env }) {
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
