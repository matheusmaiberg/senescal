/**
 * lib/personas-loader.mjs — Leitura e cache de personas do disco.
 *
 * Fonte única para carregar personas (bases + concretas) de
 * `templates/claude/personas/`. Parseia frontmatter via `parseFrontmatter`
 * (lib/frontmatter.mjs, DRY), cacheia em memória e expõe API de listagem.
 *
 * Definições:
 *   - **base**: persona cujo nome começa com `_base/`. Template de herança,
 *     NÃO é renderizada como agent standalone.
 *   - **concreta**: persona cujo nome NÃO começa com `_base/`. Pode ter
 *     `extends: _base/<nome>` (herda corpo + meta da base) ou ser standalone.
 *
 * Validações no load (fail-loud):
 *   - base com `extends` próprio → throw (profundidade máx 1)
 *   - `extends` pra base inexistente → throw (nome da base faltando)
 *   - persona base DEVE ter nome começando com `_base/` se estiver em
 *     subpasta `_base/` (convenção de namespace)
 */

import { readFile, readdir, stat } from 'node:fs/promises';
import { join, sep } from 'node:path';
import { parseFrontmatter } from './frontmatter.mjs';

/** Cache de personas carregadas. Chave = nome canônico (com `/` p/ subpastas). */
const personasCache = new Map();

/**
 * Resolve o path absoluto de uma persona pelo nome canônico.
 * Aceita 'github-implementor' ou '_base/implementor' — ambos resolvem pra
 * `<personasDir>/<nome>.md`.
 */
async function resolvePersonaPath(name, personasDir) {
  const path = join(personasDir, `${name}.md`);
  try {
    const s = await stat(path);
    if (s.isFile()) return path;
  } catch { /* not found */ }
  throw new Error(`persona "${name}" não encontrada em ${personasDir}`);
}

/**
 * Lista recursivamente todos os .md sob `dir`, retornando nomes canônicos
 * (sem .md, com `/` pra subpastas). Ordenação alfabética p/ determinismo.
 */
async function listAllNames(dir, base = dir, acc = []) {
  const entries = await readdir(dir, { withFileTypes: true });
  for (const entry of entries) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      await listAllNames(full, base, acc);
    } else if (entry.isFile() && entry.name.endsWith('.md')) {
      const rel = full.slice(base.length + 1).replace(/\.md$/, '').split(sep).join('/');
      acc.push(rel);
    }
  }
  return acc;
}

/**
 * Lê e parseia uma persona do disco. Cacheia o resultado.
 * Retorna { meta, body } — persona BRUTA, sem resolver extends.
 *
 * Validações aplicadas:
 *   - se nome começa com `_base/` E tem `extends` → throw (profundidade máx 1)
 */
export async function loadPersona(name, personasDir) {
  const cacheKey = `${personasDir}::${name}`;
  if (personasCache.has(cacheKey)) return personasCache.get(cacheKey);

  const path = await resolvePersonaPath(name, personasDir);
  const raw = await readFile(path, 'utf8');
  const parsed = parseFrontmatter(raw, name);

  // Validação: base (nome com _base/) NÃO pode ter extends
  if (name.startsWith('_base/') && parsed.meta.extends) {
    throw new Error(
      `persona base "${name}" não pode ter \`extends\` (profundidade máxima = 1; base é folha da herança)`,
    );
  }

  // Validação: extends deve apontar pra base existente (nome começa com _base/)
  if (parsed.meta.extends && !String(parsed.meta.extends).startsWith('_base/')) {
    throw new Error(
      `persona "${name}" tem \`extends: ${parsed.meta.extends}\` — destino deve começar com \`_base/\``,
    );
  }

  personasCache.set(cacheKey, parsed);
  return parsed;
}

/**
 * Lista TODAS as personas (nomes canônicos), incluindo bases.
 */
export async function listPersonas(personasDir) {
  return listAllNames(personasDir);
}

/**
 * Lista só as personas CONCRETAS (nomes que não começam com `_base/`).
 */
export async function listConcretePersonas(personasDir) {
  const all = await listAllNames(personasDir);
  return all.filter(n => !n.startsWith('_base/'));
}

/**
 * Carrega todas as personas do diretório (cacheia todas). Útil pra preparar
 * o mapa de bases antes de resolver concretas.
 * Retorna Map<name, { meta, body }>.
 */
export async function loadAllPersonas(personasDir) {
  const names = await listAllNames(personasDir);
  const map = new Map();
  for (const name of names) {
    map.set(name, await loadPersona(name, personasDir));
  }
  return map;
}

/**
 * Limpa o cache — exposto p/ testes.
 */
export function _clearCache() {
  personasCache.clear();
}
