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
// Layout canônico v0.7.0 (.prismanage/) com fallback legado. Espelha o
// resolver ESM (src/lib/manage-config.mjs) — a duplicata CJS ficou para trás
// quando #10/#43 migraram a config, quebrando TODO commit (hook lia o arquivo
// legado ausente → {} → requireProj lançava).
const CONFIG_CANONICAL = path.join('.prismanage', 'config.json');
const CONFIG_LOCAL = path.join('.prismanage', 'config.local.json');
const CONFIG_LEGACY = 'manage.config.json';
// Marcadores de raiz (qualquer um identifica um projeto prismanage).
const CONFIG_MARKERS = [CONFIG_CANONICAL, CONFIG_LEGACY];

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
    if (CONFIG_MARKERS.some((m) => fs.existsSync(path.join(dir, m)))) return dir;
    const parent = path.dirname(dir);
    if (parent === dir) return null;
    dir = parent;
  }
}

/** Merge profundo raso (objetos aninhados mesclam; arrays/escalares substituem). */
function deepMerge(base, over) {
  if (!over || typeof over !== 'object' || Array.isArray(over)) return over ?? base;
  const out = Array.isArray(base) ? [] : Object.assign({}, base);
  for (const k of Object.keys(over)) {
    const b = base ? base[k] : undefined;
    const o = over[k];
    out[k] = (b && typeof b === 'object' && !Array.isArray(b) && o && typeof o === 'object' && !Array.isArray(o))
      ? deepMerge(b, o)
      : o;
  }
  return out;
}

function readJsonOrNull(file) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return null;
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

/**
 * Loader TOLERANTE da config (defaults mínimos se ausente).
 * Resolução (espelha o resolver ESM): .prismanage/config.json → legado
 * manage.config.json → {}. Merge de .prismanage/config.local.json (overrides
 * por máquina) sobre a base. fail-soft: hooks não devem quebrar por falta de config.
 */
function loadConfigTolerant(root) {
  const base =
    readJsonOrNull(path.join(root, CONFIG_CANONICAL)) ??
    readJsonOrNull(path.join(root, CONFIG_LEGACY)) ??
    {};
  const local = readJsonOrNull(path.join(root, CONFIG_LOCAL));
  return local ? deepMerge(base, local) : base;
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
