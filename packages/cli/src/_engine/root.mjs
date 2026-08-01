/**
 * _engine/root.mjs — Resolvedor ÚNICO da raiz do projeto consumidor + paths.
 *
 * Substitui os cálculos ad-hoc `resolve(__dirname, '..','..','..')` espalhados
 * (context.mjs, utils/paths.mjs, discover.mjs, status.mjs). NADA mais deve
 * derivar a raiz por conta própria.
 *
 * PRECEDÊNCIA de resolveProjectRoot():
 *   0. (#336) Se cwd está em git repo/worktree E PRISMANAGE_ROOT diverge do
 *      git-toplevel atual → usar git-toplevel. Evita que a env (herdada do
 *      repo principal ou de outra worktree) contamine a resolução. git-toplevel
 *      já respeita worktree automaticamente (retorna a raiz DA worktree).
 *   1. env PRISMANAGE_ROOT (se absoluto e existente)     — set pelo bin, 1x
 *   2. walk-up de process.cwd() → 1º dir com manage.config.json (closest-wins)
 *   3. git rev-parse --show-toplevel
 *   4. fallback legado = resolve(packageRoot, '..')
 *      onde packageRoot = dir que contém bin/ e src/ (este arquivo vive em
 *      src/_engine/, logo packageRoot = resolve(__dirname,'..','..')).
 *      [FIX#3] UM único '..' a partir de packageRoot — NÃO três de __dirname.
 *
 * Memoizado: resolve uma vez por processo. Idempotente com o bin (que seta
 * PRISMANAGE_ROOT antes de qualquer import dinâmico do _engine).
 */

import nodePath from 'node:path';
import fsSync from 'node:fs';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = nodePath.dirname(__filename);

// src/_engine/ → src/ → packageRoot (o dir que contém bin/ e src/).
export const PACKAGE_ROOT = nodePath.resolve(__dirname, '..', '..');

// Nomes de arquivo reconhecidos como marcadores do root do projeto.
// O canônico (.prismanage/config.json) é checado ANTES do legado.
const CONFIG_FILENAME        = 'manage.config.json';
const CANONICAL_CONFIG_PATH  = nodePath.join('.prismanage', 'config.json');

/**
 * Defaults dos paths do projeto (relativos ao root), na convenção padrão do monorepo.
 * FONTE ÚNICA — merge raso sobre o bloco `paths` do manage.config.json.
 */
export const DEFAULT_PATHS = Object.freeze({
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
  return typeof p === 'string' && p.length > 0 && nodePath.isAbsolute(p) && fsSync.existsSync(p);
}

/**
 * Walk-up a partir de `start` procurando o 1º dir com:
 *   .prismanage/config.json  (canônico — verificado primeiro)
 *   manage.config.json       (legado)
 */
function findConfigUpwards(start) {
  let dir = nodePath.resolve(start);
  while (true) {
    if (fsSync.existsSync(nodePath.join(dir, CANONICAL_CONFIG_PATH))) return dir;
    if (fsSync.existsSync(nodePath.join(dir, CONFIG_FILENAME))) return dir;
    const parent = nodePath.dirname(dir);
    if (parent === dir) return null; // chegou na raiz do FS
    dir = parent;
  }
}

/** git rev-parse --show-toplevel (best-effort; retorna null se não for repo). */
function gitToplevel(cwd) {
  try {
    const out = execFileSync('git', ['rev-parse', '--show-toplevel'], {
      cwd,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim();
    return out ? nodePath.resolve(out) : null;
  } catch {
    return null;
  }
}

/**
 * Normaliza case do path (Windows: C:/ vs c:/; macOS case-insensitive).
 * Fall-back: retorna o input se realpath falhar (path inexistente, symlink
 * quebrado, etc). #336 — sem isso, startsWith dá false-negative quando
 * PRISMANAGE_ROOT e git-toplevel divergem só no case.
 */
function normalizeCase(p) {
  try { return fsSync.realpathSync.native(p); } catch { return p; }
}

/**
 * Resolve a raiz do projeto consumidor (memoizado por processo).
 * @param {{ cwd?: string, force?: boolean }} [opts]
 * @returns {string} caminho absoluto da raiz
 */
export function resolveProjectRoot({ cwd = process.cwd(), force = false } = {}) {
  if (_rootCache && !force) return _rootCache;

  const envRoot = process.env.PRISMANAGE_ROOT;

  // 0. (#336) Worktree anti-contaminação: se cwd está em git repo (ou worktree)
  //    E PRISMANAGE_ROOT aponta pra um ANCESTRAL do git-toplevel atual (i.e., o
  //    repo principal), a env tá contaminada — agente herdou PRISMANAGE_ROOT do
  //    repo mas está rodando numa worktree. git-toplevel já retorna a raiz DA
  //    worktree quando cwd é worktree — vence.
  //
  //    Critério de "ancestral" (`gitTop.startsWith(envResolved + sep)`) é o que
  //    distingue contaminação real de isolamento deliberado (tests que setam
  //    PRISMANAGE_ROOT pra tmpdir). Se envRoot é tmpdir (fora do repo), não é
  //    ancestral de gitTop → não se aplica, env vence (comportamento antigo).
  const gitTop = gitToplevel(cwd);
  if (gitTop && isAbsExisting(envRoot)) {
    const envResolved = normalizeCase(nodePath.resolve(envRoot));
    const gitTopNorm = normalizeCase(gitTop);
    if (envResolved !== gitTopNorm && gitTopNorm.startsWith(envResolved + nodePath.sep)) {
      _rootCache = gitTop;
      return _rootCache;
    }
  }

  // 1. env explícito (o bin seta isto 1x; demais imports reusam).
  if (isAbsExisting(envRoot)) {
    _rootCache = nodePath.resolve(envRoot);
    return _rootCache;
  }

  // 2. walk-up procurando manage.config.json (closest-wins).
  const byConfig = findConfigUpwards(cwd);
  if (byConfig) {
    // [GUARD] avisa se o config encontrado não bate com o git-toplevel
    // (colisão de config / config aninhado). Não bloqueia — apenas alerta.
    const top = gitToplevel(cwd);
    if (top && nodePath.resolve(top) !== nodePath.resolve(byConfig)
        && process.env.PRISMANAGE_DEBUG) {
      // stderr para não poluir --json em stdout
      console.error(
        `\x1b[33m[prismanage] aviso: manage.config.json em ${byConfig} ` +
        `difere do git toplevel ${top} — usando o config (closest-wins).\x1b[0m`,
      );
    }
    _rootCache = byConfig;
    return _rootCache;
  }

  // 3. git toplevel.
  const top = gitToplevel(cwd);
  if (top) {
    _rootCache = top;
    return _rootCache;
  }

  // 4. fallback legado: UM '..' a partir do packageRoot. [FIX#3]
  //    - no consumidor (CLI vendorizado em <root>/prismanage/) → <root>.
  //    - no monorepo (packages/cli) → packages/ (dev usa o fixture via walk-up).
  _rootCache = nodePath.resolve(PACKAGE_ROOT, '..');
  return _rootCache;
}

/** Zera o memo (usado em testes que fazem chdir). */
export function resetProjectRootCache() {
  _rootCache = null;
}

/**
 * Constrói o objeto de paths canônico a partir do root + config.
 * Merge raso: DEFAULT_PATHS ← cfg.paths. Cada valor é resolvido relativo ao root.
 * `scripts` é SEMPRE o packageRoot (dir do próprio CLI), independente do config.
 *
 * @param {string} root — raiz absoluta do projeto
 * @param {object} [cfg] — manage.config.json já carregado (ou {})
 * @returns {{ root:string, app:string, dist:string, data:string,
 *             content:string, docs:string, cms:string, hooks:string,
 *             scripts:string }}
 */
export function resolvePaths(root, cfg = {}) {
  const rel = { ...DEFAULT_PATHS, ...(cfg && cfg.paths ? cfg.paths : {}) };
  const abs = { root: nodePath.resolve(root) };
  for (const [key, relPath] of Object.entries(rel)) {
    abs[key] = nodePath.resolve(root, relPath);
  }
  // scripts = packageRoot (templates/, hooks entrypoints e o próprio bin vivem aqui).
  abs.scripts = PACKAGE_ROOT;
  return abs;
}
