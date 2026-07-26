/**
 * agent/lib/node-modules-link.mjs — Provisiona node_modules numa worktree nova.
 *
 * Uma worktree git compartilha o `.git` mas tem árvore de trabalho própria, e
 * `node_modules` é gitignored → nasce AUSENTE na worktree. Sem ele, `tsc -b`,
 * vitest e o pre-commit (que roda build) falham, e o agente isolado não consegue
 * validar nada — foi o atrito real que a Sessão B contornou com junction na mão.
 *
 * Este helper cria um **junction (Windows) / symlink de diretório (Unix)**
 * apontando para o `node_modules` do dir principal, para cada subdir que tem um
 * (raiz + subdirs de 1º nível, ex.: `app/`).
 *
 * Desacoplado de propósito, 3 camadas:
 *   - `planNodeModulesLinks(mainDirs, worktreeHas)` — PURA, testável com literais:
 *     decide o que linkar (pula o que a worktree já tem).
 *   - `discoverNodeModulesDirs(root)` — IMPURA: varre o fs em busca de node_modules.
 *   - `applyNodeModulesLinks(main, worktree, rels)` — IMPURA: cria os links.
 *   - `provisionNodeModules(main, worktree)` — fachada (discover→plan→apply).
 *
 * Best-effort: NUNCA lança — falha vira item em `failed`, jamais aborta o
 * `agent sync start` (a worktree é útil mesmo sem o link; o dono roda `npm i`).
 */

import fs from 'node:fs';
import path from 'node:path';

import { parseYaml } from '#lib/yaml';

/**
 * Decide, PURAMENTE, quais subdirs linkar: os que têm node_modules no principal
 * e que a worktree ainda não tem. `''` representa a raiz.
 * @param {string[]} mainWithNodeModules
 * @param {Set<string>|string[]} [worktreeAlreadyHas]
 * @returns {string[]}
 */
export function planNodeModulesLinks(mainWithNodeModules, worktreeAlreadyHas = []) {
  const has = worktreeAlreadyHas instanceof Set ? worktreeAlreadyHas : new Set(worktreeAlreadyHas);
  const seen = new Set();
  return mainWithNodeModules.filter((d) => !has.has(d) && !seen.has(d) && seen.add(d));
}

/**
 * Lê os globs de `packages:` do pnpm-workspace.yaml na raiz, via o parser YAML
 * compartilhado (`#lib/yaml`) — evita reimplementar parsing ad-hoc e escopa
 * corretamente à chave `packages:` (não casa `- 'x/*'` soltos em outro lugar
 * do arquivo). Arquivo ausente ou sem `packages:` válido → [] (caller cai só
 * no scan de 1 nível, igual hoje — zero regressão pra quem não usa pnpm
 * workspaces).
 * @param {string} root
 * @returns {string[]} globs brutos (ex.: ['packages/*'])
 */
export function readWorkspaceGlobs(root) {
  let text;
  try {
    text = fs.readFileSync(path.join(root, 'pnpm-workspace.yaml'), 'utf8');
  } catch {
    return [];
  }
  const parsed = parseYaml(text);
  return Array.isArray(parsed?.packages) ? parsed.packages.filter((s) => typeof s === 'string') : [];
}

/**
 * Expande um glob `prefixo/*` (1 wildcard final — único formato usado pelo
 * pnpm-workspace.yaml deste ecossistema) nos subdiretórios reais existentes.
 * Formato fora desse padrão (`**`, wildcard no meio) → [] (best-effort).
 * @param {string} root
 * @param {string} glob
 * @returns {string[]} paths relativos ao root, com '/' (não path.sep)
 */
export function expandWorkspaceGlob(root, glob) {
  const m = /^([^*]+)\/\*$/.exec(glob);
  if (!m) return [];
  const prefix = m[1];
  try {
    return fs
      .readdirSync(path.join(root, prefix), { withFileTypes: true })
      .filter((e) => e.isDirectory())
      .map((e) => `${prefix}/${e.name}`);
  } catch {
    return [];
  }
}

/**
 * Varre `root` (raiz + subdirs de 1º nível) e devolve os subdirs relativos que
 * têm um `node_modules` (`''` = raiz). Ignora `.git`, `worktrees/` e dotdirs.
 * Também alcança pacotes de workspace pnpm 2+ níveis abaixo da raiz (ex.:
 * `packages/cli`), lidos de `pnpm-workspace.yaml`.
 * @param {string} root
 * @returns {string[]}
 */
export function discoverNodeModulesDirs(root) {
  const found = [];
  const seen = new Set();
  const hasNm = (rel) => {
    try {
      const nm = path.join(root, rel, 'node_modules');
      return fs.existsSync(nm) && fs.statSync(nm).isDirectory();
    } catch {
      return false;
    }
  };
  const push = (rel) => {
    if (seen.has(rel)) return;
    seen.add(rel);
    if (hasNm(rel)) found.push(rel);
  };

  push('');
  try {
    for (const entry of fs.readdirSync(root, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      if (entry.name === 'node_modules' || entry.name === 'worktrees' || entry.name.startsWith('.')) continue;
      push(entry.name);
    }
  } catch {
    /* dir ilegível — best-effort */
  }

  // Pacotes de workspace pnpm (ex.: packages/cli) ficam 2+ níveis abaixo da
  // raiz — o scan acima só cobre 1 nível e nunca os alcança.
  for (const glob of readWorkspaceGlobs(root)) {
    for (const rel of expandWorkspaceGlob(root, glob)) push(rel);
  }

  return found;
}

/**
 * Cria os links (junction no Windows, symlink de dir no Unix). Best-effort:
 * nunca lança; devolve o resumo.
 * @returns {{ linked: string[], skipped: string[], failed: Array<{rel:string, error:string}> }}
 */
export function applyNodeModulesLinks(mainRoot, worktreeRoot, rels) {
  const linkType = process.platform === 'win32' ? 'junction' : 'dir';
  const linked = [];
  const skipped = [];
  const failed = [];
  for (const rel of rels) {
    const linkPath = path.join(worktreeRoot, rel, 'node_modules');
    try {
      if (fs.existsSync(linkPath)) {
        skipped.push(rel);
        continue;
      }
      fs.mkdirSync(path.dirname(linkPath), { recursive: true });
      fs.symlinkSync(path.join(mainRoot, rel, 'node_modules'), linkPath, linkType);
      linked.push(rel);
    } catch (err) {
      failed.push({ rel, error: err.message });
    }
  }
  return { linked, skipped, failed };
}

/** Fachada: descobre no principal, planeja contra o que a worktree já tem, aplica. */
export function provisionNodeModules(mainRoot, worktreeRoot) {
  const rels = planNodeModulesLinks(discoverNodeModulesDirs(mainRoot), discoverNodeModulesDirs(worktreeRoot));
  return applyNodeModulesLinks(mainRoot, worktreeRoot, rels);
}
