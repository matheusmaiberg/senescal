/**
 * _engine/context.mjs — Constrói o objeto ctx injetado em cada plugin.
 *
 * O ctx é a única interface entre o engine e os plugins.
 * process.env é acessado diretamente nos plugins quando necessário.
 */

import { resolveProjectRoot, resolvePaths } from './root.mjs';
import { tone } from '../lib/view.mjs';
import { getLoadedSources, getLoadedFiles } from '../lib/env-loader.mjs';

// ─── logger ──────────────────────────────────────────────────────────────────
// Cores só em TTY interativo (lib/view.mjs → lib/colors.mjs) — em pipe (agente/CI) sai texto puro.

function makeLogger(jsonMode = false) {
  return {
    info:  (msg, ...args) => {
      if (!jsonMode) console.log(`${tone.accent('[INFO ]')} ${msg}`, ...args);
    },
    warn:  (msg, ...args) => {
      if (!jsonMode) console.warn(`${tone.warn('[WARN ]')} ${msg}`, ...args);
    },
    error: (msg, ...args) => {
      if (!jsonMode) console.error(`${tone.danger('[ERROR]')} ${msg}`, ...args);
    },
    debug: (msg, ...args) => {
      if (!jsonMode && process.env.SENESCAL_DEBUG) {
        console.log(`${tone.muted('[DEBUG]')} ${msg}`, ...args);
      }
    },
    success: (msg, ...args) => {
      if (!jsonMode) console.log(`${tone.ok('[ OK  ]')} ${msg}`, ...args);
    },
  };
}

import { parseArgs } from '../lib/args.mjs';
import { loadManageConfig } from '../lib/manage-config.mjs';

// ─── readConfig ─────────────────────────────────────────────────────────────-

function readConfig() {
  return loadManageConfig();
}

// ─── buildContext ─────────────────────────────────────────────────────────────

/**
 * Constrói o objeto ctx completo para injeção num plugin.
 *
 * @param {string[]} args — argv restante após domain/action/subcommand
 * @param {{ jsonMode?: boolean }} [opts]
 * @returns {object} ctx
 */
export function buildContext(args, { jsonMode = false } = {}) {
  const parsedArgs = parseArgs(args);

  const root = resolveProjectRoot();
  const cfg  = readConfig();

  return {
    log: makeLogger(jsonMode || parsedArgs.flags.json),

    paths: resolvePaths(root, cfg),

    config: cfg,

    args: parsedArgs,

    env: process.env,

    envSources: getLoadedSources(),

    envFiles: getLoadedFiles(),
  };
}
