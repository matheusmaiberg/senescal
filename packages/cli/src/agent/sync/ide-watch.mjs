/**
 * agent/sync/ide-watch.mjs — Background watcher que detecta quando master avança
 * e faz ff-only na worktree IDE (L2 Watcher).
 *
 * Arquitetura (desacoplamento pragmático):
 *   1. Ports = typedef JSDoc (zero classe).
 *   2. Lógica pura (`tick`) separada de I/O (`startWatcher`).
 *   3. Adapters default envolvem #lib/git, node:fs, process.
 *   4. Testes injetam mocks — lógica pura testável sem disco/rede/processos.
 *
 * Fluxo:
 *   - Poll a cada 5s (configurável).
 *   - `git fetch origin master` + compara SHA da worktree IDE vs `origin/master`.
 *   - Se atrás e árvore limpa: `git merge --ff-only origin/master`.
 *   - PID file em `.prismanage/ide-watch.pid` para evitar duplicatas.
 *   - Graceful shutdown: SIGINT/SIGTERM limpa PID file.
 *
 * Ports:
 *   - GitPort: executa comandos git (fetch, rev-parse, merge --ff-only, behind, isDirty).
 *   - PidPort: lê/escreve/remove PID file.
 *   - LogPort: log (stderr por default, arquivo em modo daemon).
 */

import fs from 'node:fs';
import path from 'node:path';
import { fork } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { mainWorktreePath } from '../lib/worktree.mjs';
import { git, isDirty as gitIsDirty } from '#lib/git';

// ─── Types ────────────────────────────────────────────────────────────────

/**
 * @typedef {Object} GitPort
 * @property {(remote: string, branch: string) => boolean} fetch — fetch remote branch.
 * @property {(ref: string, cwd: string) => string|null} sha — resolve ref para SHA (null se falhar).
 * @property {(ref: string, cwd: string) => boolean} ffMerge — merge --ff-only (true se sucesso).
 * @property {(cwd: string, intb: string) => number} behind — quantos commits HEAD está atrás de origin/<intb>.
 * @property {(cwd: string) => boolean} isDirty — true se a worktree tem mudanças não-commitadas.
 */

/**
 * @typedef {Object} PidPort
 * @property {(pid: number) => void} writePid — escreve PID file.
 * @property {() => void} removePid — remove PID file.
 * @property {() => number|null} readPid — lê PID do arquivo (null se ausente/inválido).
 */

/**
 * @typedef {Object} LogPort
 * @property {(msg: string) => void} log — mensagem informativa.
 * @property {(msg: string) => void} error — mensagem de erro.
 */

/**
 * @typedef {Object} TickResult
 * @property {boolean} updated — true se fez ff-merge.
 * @property {number} behind — quantos commits atrás estava (0 se já no topo).
 */

// ─── Lógica pura ────────────────────────────────────────────────────────────

/**
 * Um ciclo de polling: fetch + compara SHAs + ff-merge se atrás e limpo.
 * 100% pura: toda I/O via portas injetáveis (sem import direto de #lib/git no corpo).
 *
 * @param {GitPort} gitPort
 * @param {string} idePath — path da worktree IDE.
 * @param {string} intb — integration branch (ex: "master").
 * @returns {TickResult}
 */
export function tick(gitPort, idePath, intb) {
  // 1. Fetch remote-tracking
  gitPort.fetch('origin', intb);

  // 2. Compara SHAs
  const ideSha = gitPort.sha('HEAD', idePath);
  const remoteSha = gitPort.sha(`origin/${intb}`, idePath);

  if (!ideSha || !remoteSha) {
    return { updated: false, behind: 0 };
  }

  if (ideSha === remoteSha) {
    return { updated: false, behind: 0 };
  }

  // 3. Conta quantos commits atrás (via porta)
  const behind = gitPort.behind(idePath, intb);

  // 4. Se árvore suja, não faz merge (retorna behind mas updated=false)
  if (gitPort.isDirty(idePath)) {
    return { updated: false, behind };
  }

  // 5. Tenta ff-merge
  const merged = gitPort.ffMerge(`origin/${intb}`, idePath);
  return { updated: merged, behind };
}

// ─── Adapters default ─────────────────────────────────────────────────────

/**
 * Adapter default para GitPort — usa #lib/git.
 * @returns {GitPort}
 */
export function defaultGitPort() {
  return {
    fetch(remote, branch) {
      const res = git(['fetch', remote, branch], { allowFail: true });
      return res.ok;
    },
    sha(ref, cwd) {
      const res = git(['rev-parse', ref], { cwd, allowFail: true });
      return res.ok ? res.stdout.trim() : null;
    },
    ffMerge(ref, cwd) {
      const res = git(['merge', '--ff-only', ref], { cwd, allowFail: true });
      return res.ok;
    },
    behind(cwd, intb) {
      // rev-list --left-right --count HEAD...origin/<intb>
      // Retorna "ahead\tbehind" — queremos o behind (segundo número).
      const res = git(['rev-list', '--left-right', '--count', `HEAD...origin/${intb}`], {
        cwd, allowFail: true,
      });
      if (!res.ok || !res.stdout) return 0;
      const parts = res.stdout.split(/\s+/).map((n) => Number(n) || 0);
      return parts[1] || 0;
    },
    isDirty(cwd) {
      return gitIsDirty(cwd, { ignoreEol: true }).dirty;
    },
  };
}

/**
 * Adapter default para PidPort — usa node:fs síncrono.
 * @param {string} pidFile — path absoluto do PID file.
 * @returns {PidPort}
 */
export function defaultPidPort(pidFile) {
  return {
    writePid(pid) {
      fs.mkdirSync(path.dirname(pidFile), { recursive: true });
      fs.writeFileSync(pidFile, String(pid), 'utf-8');
    },
    removePid() {
      try { fs.unlinkSync(pidFile); } catch { /* já ausente */ }
    },
    readPid() {
      try {
        const content = fs.readFileSync(pidFile, 'utf-8').trim();
        const pid = Number(content);
        return Number.isFinite(pid) && pid > 0 ? pid : null;
      } catch {
        return null;
      }
    },
  };
}

/**
 * Adapter default para LogPort — stderr.
 * @param {boolean} [quiet=false] — se true, suprime log (útil em testes).
 * @returns {LogPort}
 */
export function defaultLogPort(quiet = false) {
  return {
    log(msg) { if (!quiet) process.stderr.write(`[ide-watch] ${msg}\n`); },
    error(msg) { if (!quiet) process.stderr.write(`[ide-watch] ERROR: ${msg}\n`); },
  };
}

/**
 * Adapter de LogPort que escreve em arquivo (para modo daemon).
 * @param {string} logFile — path absoluto do arquivo de log.
 * @returns {LogPort}
 */
export function fileLogPort(logFile) {
  return {
    log(msg) {
      fs.appendFileSync(logFile, `[${new Date().toISOString()}] ${msg}\n`, 'utf-8');
    },
    error(msg) {
      fs.appendFileSync(logFile, `[${new Date().toISOString()}] ERROR: ${msg}\n`, 'utf-8');
    },
  };
}

// ─── Watcher (loop com I/O) ───────────────────────────────────────────────

/**
 * Inicia o watcher em loop. Retorna uma função `stop()` para encerrar graciosamente.
 *
 * @param {object} deps
 * @param {GitPort} deps.gitPort
 * @param {PidPort} deps.pidPort
 * @param {LogPort} deps.logPort
 * @param {object} opts
 * @param {string} opts.idePath — path da worktree IDE.
 * @param {string} opts.integrationBranch — branch de integração (ex: "master").
 * @param {number} [opts.interval=5000] — intervalo de polling em ms.
 * @returns {{ stop: () => void }}
 */
export function startWatcher(deps, opts) {
  const { gitPort, pidPort, logPort } = deps;
  const { idePath, integrationBranch, interval = 5000 } = opts;

  // 1. PID file (evita duplicatas)
  const existingPid = pidPort.readPid();
  if (existingPid) {
    logPort.log(`Watcher já rodando (PID ${existingPid}). Use --stop para encerrar.`);
    return { stop: () => {} };
  }

  pidPort.writePid(process.pid);
  logPort.log(`Watcher iniciado (PID ${process.pid}), polling a cada ${interval}ms`);

  // 2. Cleanup handlers
  let stopped = false;
  const cleanup = () => {
    if (stopped) return;
    stopped = true;
    pidPort.removePid();
    logPort.log('Watcher encerrado');
  };

  const onSigint = () => { cleanup(); process.exit(0); };
  const onSigterm = () => { cleanup(); process.exit(0); };

  process.on('SIGINT', onSigint);
  process.on('SIGTERM', onSigterm);

  // 3. Loop de polling
  let timer = null;
  const poll = () => {
    if (stopped) return;
    try {
      const result = tick(gitPort, idePath, integrationBranch);
      if (result.updated) {
        logPort.log(`Fast-forward: ${result.behind} commit(s) aplicados`);
      }
    } catch (err) {
      logPort.error(`Tick falhou: ${err.message}`);
    }
    if (!stopped) {
      timer = setTimeout(poll, interval);
    }
  };

  // Primeiro tick imediato
  poll();

  return {
    stop() {
      if (timer) clearTimeout(timer);
      cleanup();
      process.removeListener('SIGINT', onSigint);
      process.removeListener('SIGTERM', onSigterm);
    },
  };
}

// ─── Helpers de alto nível ────────────────────────────────────────────────

/**
 * Path do PID file do watcher (derivado do main worktree).
 * @param {object} ctx
 * @returns {string}
 */
export function watcherPidPath(ctx) {
  return path.join(mainWorktreePath(ctx), '.prismanage', 'ide-watch.pid');
}

/**
 * Para o watcher lendo o PID file e enviando SIGTERM.
 * @param {PidPort} pidPort
 * @param {LogPort} logPort
 * @returns {{ ok: boolean, message: string }}
 */
export function stopWatcher(pidPort, logPort) {
  const pid = pidPort.readPid();
  if (!pid) {
    return { ok: true, message: 'Nenhum watcher rodando (PID file ausente).' };
  }

  try {
    process.kill(pid, 'SIGTERM');
    pidPort.removePid();
    logPort.log(`Watcher (PID ${pid}) encerrado`);
    return { ok: true, message: `Watcher (PID ${pid}) encerrado.` };
  } catch (err) {
    // Processo já não existe — limpa PID file stale
    pidPort.removePid();
    logPort.log(`Watcher (PID ${pid}) já não existia; PID file limpo`);
    return { ok: true, message: `Watcher (PID ${pid}) já havia encerrado; PID file limpo.` };
  }
}

/**
 * Inicia o watcher em modo daemon (fork + detach).
 * @param {object} opts
 * @param {string} opts.idePath
 * @param {string} opts.integrationBranch
 * @param {number} opts.interval
 * @param {string} opts.pidFile
 * @param {string} opts.logFile
 * @returns {{ ok: boolean, message: string, pid?: number }}
 */
export function startWatcherDaemon(opts) {
  const { pidFile, logFile, idePath, integrationBranch, interval } = opts;

  // Verifica se já existe um watcher rodando
  const pidPort = defaultPidPort(pidFile);
  const existingPid = pidPort.readPid();
  if (existingPid) {
    return {
      ok: true,
      message: `Watcher já rodando (PID ${existingPid}). Use --stop para encerrar.`,
      pid: existingPid,
    };
  }

  // Fork do próprio módulo em modo worker
  const workerFile = fileURLToPath(new URL('./ide-watch-worker.mjs', import.meta.url));
  const child = fork(workerFile, [], {
    detached: true,
    stdio: ['ignore', 'ignore', 'ignore', 'ipc'],
    env: {
      ...process.env,
      IDE_WATCH_IDE_PATH: idePath,
      IDE_WATCH_INTB: integrationBranch,
      IDE_WATCH_INTERVAL: String(interval),
      IDE_WATCH_PID_FILE: pidFile,
      IDE_WATCH_LOG_FILE: logFile,
    },
  });

  child.unref();

  return {
    ok: true,
    message: `Watcher iniciado em background (PID ${child.pid}). Log: ${logFile}`,
    pid: child.pid,
  };
}
