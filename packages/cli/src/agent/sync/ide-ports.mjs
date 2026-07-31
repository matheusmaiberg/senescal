/**
 * agent/sync/ide-ports.mjs — Ports compartilhados pelas 5 features IDE (L1-L5).
 *
 * Arquitetura (desacoplamento pragmático):
 *   1. Ports = typedef JSDoc (zero classe).
 *   2. Adapters default = wrappers sobre I/O real (#lib/git, node:fs, child_process).
 *   3. Testes injetam mocks no lugar dos adapters — lógica pura testável sem disco/rede.
 *
 * Ports:
 *   - GitPort: executa comandos git (wrapper sobre #lib/git).
 *   - FsPort: operações de disco (leitura/escrita de marker, etc).
 *   - ProcessPort: which/spawn (detecção de binários no PATH).
 *
 * Re-exporta defaultProcessPort p/ compat com ide-editor.mjs (L3).
 */

import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import { git } from '../../lib/git.mjs';

// ─── Types ────────────────────────────────────────────────────────────────

/**
 * @typedef {Object} GitPort
 * @property {(args: string[], opts?: { cwd?: string, allowFail?: boolean }) => { ok: boolean, stdout: string, stderr: string }} exec
 */

/**
 * @typedef {Object} FsPort
 * @property {(p: string) => string} readFile
 * @property {(p: string, c: string) => void} writeFile
 * @property {(p: string) => boolean} exists
 * @property {(p: string) => void} unlink
 * @property {(p: string) => void} mkdir
 * @property {(p: string) => void} rm — Remove arquivo ou diretório recursivamente (best-effort).
 */

/**
 * @typedef {Object} ProcessPort
 * @property {(bin: string) => string|null} which — Resolve binário no PATH (null se ausente).
 * @property {(cmd: string, args: string[], opts?: object) => { ok: boolean, message?: string }} spawn — Lança processo.
 */

// ─── Adapters default ─────────────────────────────────────────────────────

/**
 * Adapter default para GitPort — usa #lib/git (spawnSync, sem shell, seguro no Windows).
 * @returns {GitPort}
 */
export function defaultGitPort() {
  return {
    exec(args, opts = {}) {
      return git(args, { allowFail: true, ...opts });
    },
  };
}

/**
 * Adapter default para FsPort — usa node:fs síncrono.
 * @returns {FsPort}
 */
export function defaultFsPort() {
  return {
    readFile(p) { return fs.readFileSync(p, 'utf-8'); },
    writeFile(p, c) { fs.writeFileSync(p, c, 'utf-8'); },
    exists(p) { return fs.existsSync(p); },
    unlink(p) { try { fs.unlinkSync(p); } catch { /* já ausente */ } },
    mkdir(p) { fs.mkdirSync(p, { recursive: true }); },
    rm(p) { try { fs.rmSync(p, { recursive: true, force: true }); } catch { /* já ausente */ } },
  };
}

/**
 * Adapter default para ProcessPort — where.exe (Windows) / which (Unix) + spawnSync.
 * Re-exportado por ide-editor.mjs p/ compatibilidade (L3).
 * @returns {ProcessPort}
 */
export function defaultProcessPort() {
  const isWin = process.platform === 'win32';
  const whichCmd = isWin ? 'where.exe' : 'which';

  return {
    which(bin) {
      try {
        const res = spawnSync(whichCmd, [bin], {
          encoding: 'utf-8',
          stdio: ['pipe', 'pipe', 'pipe'],
        });
        if (res.status === 0 && res.stdout) {
          const first = res.stdout.split(/\r?\n/)[0].trim();
          return first || null;
        }
      } catch { /* binary não encontrado */ }
      return null;
    },

    spawn(cmd, args, opts) {
      const res = spawnSync(cmd, args, {
        stdio: 'ignore',
        detached: true,
        ...opts,
      });
      if (res.error) {
        return { ok: false, message: `Erro ao spawnar ${cmd}: ${res.error.message}` };
      }
      if (res.status !== 0) {
        return { ok: false, message: `${cmd} exitou com código ${res.status}` };
      }
      return { ok: true };
    },
  };
}
