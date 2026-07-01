/**
 * _engine/context.mjs — Constrói o objeto ctx injetado em cada plugin.
 *
 * O ctx é a única interface entre o engine e os plugins.
 * process.env é acessado diretamente nos plugins quando necessário.
 */

import { resolveProjectRoot, resolvePaths } from './root.mjs';

// ─── logger ──────────────────────────────────────────────────────────────────

const RESET  = '\x1b[0m';
const BLUE   = '\x1b[34m';
const YELLOW = '\x1b[33m';
const RED    = '\x1b[31m';
const GRAY   = '\x1b[90m';
const GREEN  = '\x1b[32m';

function makeLogger(jsonMode = false) {
  return {
    info:  (msg, ...args) => {
      if (!jsonMode) console.log(`${BLUE}[INFO ]${RESET} ${msg}`, ...args);
    },
    warn:  (msg, ...args) => {
      if (!jsonMode) console.warn(`${YELLOW}[WARN ]${RESET} ${msg}`, ...args);
    },
    error: (msg, ...args) => {
      if (!jsonMode) console.error(`${RED}[ERROR]${RESET} ${msg}`, ...args);
    },
    debug: (msg, ...args) => {
      if (!jsonMode && process.env.PRISMANAGE_DEBUG) {
        console.log(`${GRAY}[DEBUG]${RESET} ${msg}`, ...args);
      }
    },
    success: (msg, ...args) => {
      if (!jsonMode) console.log(`${GREEN}[ OK  ]${RESET} ${msg}`, ...args);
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
  };
}
