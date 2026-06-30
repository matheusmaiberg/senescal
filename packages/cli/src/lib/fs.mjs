/**
 * lib/fs.mjs — Utilitários de sistema de arquivos
 *
 * Usa apenas Node.js built-ins (node:fs/promises, node:path).
 * Nenhuma dependência externa.
 */

import fsPromises from 'node:fs/promises';
import fsSync from 'node:fs';
import nodePath from 'node:path';

// ─── readJson ───────────────────────────────────────────────────────────────

/**
 * Lê e parseia um arquivo JSON.
 * @param {string} filePath — caminho absoluto
 * @returns {Promise<any>}
 */
export async function readJson(filePath) {
  const text = await fsPromises.readFile(filePath, 'utf8');
  return JSON.parse(text);
}

// ─── writeJson ──────────────────────────────────────────────────────────────

/**
 * Serializa e escreve um objeto JSON num arquivo.
 * @param {string} filePath — caminho absoluto
 * @param {any} data
 * @param {{ indent?: number }} [opts]
 */
export async function writeJson(filePath, data, { indent = 2 } = {}) {
  const text = JSON.stringify(data, null, indent) + '\n';
  await fsPromises.mkdir(nodePath.dirname(filePath), { recursive: true });
  await fsPromises.writeFile(filePath, text, 'utf8');
}

// ─── readText ───────────────────────────────────────────────────────────────

/**
 * Lê um arquivo de texto (UTF-8).
 * @param {string} filePath
 * @returns {Promise<string>}
 */
export async function readText(filePath) {
  return fsPromises.readFile(filePath, 'utf8');
}

// ─── writeText ──────────────────────────────────────────────────────────────

/**
 * Escreve texto num arquivo (UTF-8). Cria diretórios pais se necessário.
 * @param {string} filePath
 * @param {string} content
 */
export async function writeText(filePath, content) {
  await fsPromises.mkdir(nodePath.dirname(filePath), { recursive: true });
  await fsPromises.writeFile(filePath, content, 'utf8');
}

// ─── exists ─────────────────────────────────────────────────────────────────

/**
 * Verifica se um caminho existe (arquivo ou diretório).
 * @param {string} filePath
 * @returns {Promise<boolean>}
 */
export async function exists(filePath) {
  try {
    await fsPromises.access(filePath);
    return true;
  } catch {
    return false;
  }
}

// ─── glob ───────────────────────────────────────────────────────────────────

/**
 * Busca arquivos recursivamente usando padrão glob simples.
 * Suporta: *, **, ? e extensões (ex: "**\/*.mjs", "src\/**\/*.mdx").
 *
 * Implementação sem dependência externa usando fs.readdirSync recursivo.
 *
 * @param {string} pattern — padrão glob (ex: "**\/*.mjs")
 * @param {{ cwd?: string, ignore?: string[] }} [opts]
 * @returns {Promise<string[]>} — caminhos relativos ao cwd
 */
export async function glob(pattern, { cwd = process.cwd(), ignore = [] } = {}) {
  const results = [];
  const regex = globToRegex(pattern);
  const ignoreRegexes = ignore.map(globToRegex);

  await walkDir(cwd, cwd, regex, ignoreRegexes, results);
  return results.sort();
}

/** Converte padrão glob simples para RegExp */
function globToRegex(pattern) {
  // Normaliza separadores para /
  const normalized = pattern.replace(/\\/g, '/');
  let regexStr = normalized
    .replace(/[.+^${}()|[\]\\]/g, '\\$&') // escapa chars especiais (exceto * e ?)
    .replace(/\\\*/g, '__STAR__')           // protege \* escapado
    .replace(/\*\*/g, '__GLOBSTAR__')       // ** → qualquer caminho
    .replace(/\*/g, '[^/]*')               // * → qualquer coisa exceto /
    .replace(/\?/g, '[^/]')               // ? → qualquer char exceto /
    .replace(/__GLOBSTAR__\//g, '(?:.+/)?') // **/ → qualquer dir
    .replace(/__GLOBSTAR__/g, '.*')        // ** sozinho → qualquer coisa
    .replace(/__STAR__/g, '\\*');          // restaura \*

  return new RegExp(`^${regexStr}$`);
}

async function walkDir(baseDir, currentDir, regex, ignoreRegexes, results) {
  let entries;
  try {
    entries = await fsPromises.readdir(currentDir, { withFileTypes: true });
  } catch {
    return;
  }

  for (const entry of entries) {
    const fullPath = nodePath.join(currentDir, entry.name);
    const relPath = nodePath.relative(baseDir, fullPath).replace(/\\/g, '/');

    if (ignoreRegexes.some((r) => r.test(relPath))) continue;

    if (entry.isDirectory()) {
      await walkDir(baseDir, fullPath, regex, ignoreRegexes, results);
    } else if (entry.isFile()) {
      if (regex.test(relPath)) {
        results.push(relPath);
      }
    }
  }
}
