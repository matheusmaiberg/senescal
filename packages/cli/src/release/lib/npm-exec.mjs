/**
 * release/lib/npm-exec.mjs — Execução segura do npm (fonte única)
 *
 * No Windows com Node ≥ 20.12, spawnSync de `.cmd` sem shell lança EINVAL
 * (mitigação CVE-2024-27980). A saída determinística: invocar o entrypoint
 * `npm-cli.js` com o próprio node — sem shell, sem superfície de injection.
 */

import { existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { sh } from '../../github/lib/sh.mjs';

const NPM_CLI_JS = (() => {
  // npm vem junto do Node: <dir do node.exe>/node_modules/npm/bin/npm-cli.js
  const candidate = join(dirname(process.execPath), 'node_modules', 'npm', 'bin', 'npm-cli.js');
  return existsSync(candidate) ? candidate : null;
})();

/**
 * Roda `npm <args>` de forma portável.
 *
 * PRISMANAGE_ROOT é removido do ambiente do filho: é estado por-invocação do
 * CLI pai — herdado, contamina testes/scripts que resolvem a própria raiz
 * (bug real pego pelo gate de release no dogfood).
 *
 * @param {string[]} args
 * @param {{ cwd?: string, timeout?: number }} [opts]
 * @returns {string} stdout trimado (lança em exit != 0)
 */
export function runNpm(args, opts = {}) {
  const savedRoot = process.env.PRISMANAGE_ROOT;
  delete process.env.PRISMANAGE_ROOT;
  try {
    if (NPM_CLI_JS) {
      return sh(process.execPath, [NPM_CLI_JS, ...args], opts);
    }
    // Fallback (unix / node sem npm embutido): binário direto
    return sh(process.platform === 'win32' ? 'npm.cmd' : 'npm', args, opts);
  } finally {
    if (savedRoot !== undefined) process.env.PRISMANAGE_ROOT = savedRoot;
  }
}
