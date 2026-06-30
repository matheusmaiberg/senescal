/**
 * _engine/context.mjs — Constrói o objeto ctx injetado em cada plugin.
 *
 * O ctx é a única interface entre o engine e os plugins.
 * process.env é acessado diretamente nos plugins quando necessário.
 */

import nodePath from 'node:path';
import { fileURLToPath } from 'node:url';
import fsSync from 'node:fs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = nodePath.dirname(__filename);

// scripts/src/_engine/ → scripts/ → raiz do monorepo
const SCRIPTS_DIR = nodePath.resolve(__dirname, '..', '..'); // scripts/
const ROOT_DIR    = nodePath.resolve(SCRIPTS_DIR, '..');      // raiz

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

  return {
    log: makeLogger(jsonMode || parsedArgs.flags.json),

    paths: {
      root:    ROOT_DIR,
      app:     nodePath.join(ROOT_DIR, 'app'),
      dist:    nodePath.join(ROOT_DIR, 'app', 'dist'),
      data:    nodePath.join(ROOT_DIR, 'app', 'src', 'data'),
      content: nodePath.join(ROOT_DIR, 'app', 'src', 'content'),
      docs:    nodePath.join(ROOT_DIR, 'docs'),
      cms:     nodePath.join(ROOT_DIR, 'backend'),
      scripts: SCRIPTS_DIR,
    },

    config: readConfig(),

    args: parsedArgs,
  };
}
