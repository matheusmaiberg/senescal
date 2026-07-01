/**
 * hooks/lib/root.cjs — Resolvedor de root para os hooks CJS (pre-commit/pre-push/
 * check-scripts-path). Mesma precedência do src/_engine/root.mjs, mas síncrona
 * e sem ESM. Os hooks .cjs não conseguem importar ESM, então duplicamos aqui.
 *
 * Este arquivo vive em <packageRoot>/hooks/lib/. packageRoot = resolve(__dirname,'..','..').
 */
'use strict';

const path = require('path');
const fs = require('fs');
const { execFileSync } = require('child_process');

// hooks/lib/ → hooks/ → packageRoot
const PACKAGE_ROOT = path.resolve(__dirname, '..', '..');
const CONFIG_FILENAME = 'manage.config.json';

const DEFAULT_PATHS = Object.freeze({
  app:     'app',
  dist:    'app/dist',
  data:    'app/src/data',
  content: 'app/src/content',
  docs:    'docs',
  cms:     'backend',
  hooks:   'prismanage/hooks',
});

let _rootCache = null;

function isAbsExisting(p) {
  return typeof p === 'string' && p.length > 0 && path.isAbsolute(p) && fs.existsSync(p);
}

function findConfigUpwards(start) {
  let dir = path.resolve(start);
  for (;;) {
    if (fs.existsSync(path.join(dir, CONFIG_FILENAME))) return dir;
    const parent = path.dirname(dir);
    if (parent === dir) return null;
    dir = parent;
  }
}

function gitToplevel(cwd) {
  try {
    const out = execFileSync('git', ['rev-parse', '--show-toplevel'], {
      cwd,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim();
    return out ? path.resolve(out) : null;
  } catch {
    return null;
  }
}

function resolveProjectRoot(opts) {
  const cwd = (opts && opts.cwd) || process.cwd();
  const force = !!(opts && opts.force);
  if (_rootCache && !force) return _rootCache;

  const envRoot = process.env.PRISMANAGE_ROOT;
  if (isAbsExisting(envRoot)) { _rootCache = path.resolve(envRoot); return _rootCache; }

  const byConfig = findConfigUpwards(cwd);
  if (byConfig) { _rootCache = byConfig; return _rootCache; }

  const top = gitToplevel(cwd);
  if (top) { _rootCache = top; return _rootCache; }

  // fallback legado: UM '..' a partir do packageRoot. [FIX#3]
  _rootCache = path.resolve(PACKAGE_ROOT, '..');
  return _rootCache;
}

/** Loader TOLERANTE do manage.config.json (defaults mínimos se ausente). */
function loadConfigTolerant(root) {
  try {
    const raw = fs.readFileSync(path.join(root, CONFIG_FILENAME), 'utf8');
    return JSON.parse(raw);
  } catch {
    return {}; // fail-soft: hooks não devem quebrar por falta de config
  }
}

function resolvePaths(root, cfg) {
  const rel = Object.assign({}, DEFAULT_PATHS, (cfg && cfg.paths) || {});
  const abs = { root: path.resolve(root) };
  for (const key of Object.keys(rel)) abs[key] = path.resolve(root, rel[key]);
  abs.scripts = PACKAGE_ROOT;
  return abs;
}

module.exports = {
  PACKAGE_ROOT,
  DEFAULT_PATHS,
  resolveProjectRoot,
  resolvePaths,
  loadConfigTolerant,
};
