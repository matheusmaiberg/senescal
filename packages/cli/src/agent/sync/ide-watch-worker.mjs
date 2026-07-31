/**
 * agent/sync/ide-watch-worker.mjs — Worker process para o modo daemon do ide-watch.
 *
 * Este módulo é forkado pelo `startWatcherDaemon()` em `ide-watch.mjs` e roda
 * em background com stdio redirecionado. Lê configuração via env vars.
 *
 * Env vars:
 *   - IDE_WATCH_IDE_PATH: path da worktree IDE.
 *   - IDE_WATCH_INTB: integration branch (ex: "master").
 *   - IDE_WATCH_INTERVAL: intervalo de polling em ms.
 *   - IDE_WATCH_PID_FILE: path do PID file.
 *   - IDE_WATCH_LOG_FILE: path do arquivo de log.
 */

import { pathToFileURL } from 'node:url';
import {
  defaultGitPort,
  defaultPidPort,
  fileLogPort,
  startWatcher,
} from './ide-watch.mjs';

// Só executa quando rodado diretamente (node ide-watch-worker.mjs), não quando
// importado como módulo (plugin discovery, testes, etc).
const isMain = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;

if (isMain) {
  const idePath = process.env.IDE_WATCH_IDE_PATH;
  const intb = process.env.IDE_WATCH_INTB;
  const interval = Number(process.env.IDE_WATCH_INTERVAL) || 5000;
  const pidFile = process.env.IDE_WATCH_PID_FILE;
  const logFile = process.env.IDE_WATCH_LOG_FILE;

  if (!idePath || !intb || !pidFile || !logFile) {
    process.stderr.write(`[ide-watch-worker] Missing env vars\n`);
    process.exit(1);
  }

  const deps = {
    gitPort: defaultGitPort(),
    pidPort: defaultPidPort(pidFile),
    logPort: fileLogPort(logFile),
  };

  startWatcher(deps, {
    idePath,
    integrationBranch: intb,
    interval,
  });

  // Worker roda até receber SIGTERM/SIGINT (tratado pelo startWatcher)
}
