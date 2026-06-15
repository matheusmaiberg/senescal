/**
 * docs/check/conventions.mjs
 *
 * Valida que todos os arquivos em diretórios com .conventions.yml
 * respeitam as regras declaradas (prefixo, frontmatter, extensão).
 *
 * Comando: prismanage docs check conventions
 *
 * severity: 'warn' — não bloqueia, educa
 * when: ['manual', 'pre-commit']
 */

import fsPromises from 'node:fs/promises';
import nodePath from 'node:path';
import { glob, readText, exists } from '#lib/fs';
import { readYaml } from '#lib/yaml';
import { pickForContext } from '#lib/elicitation';

// Arquivos e diretórios a ignorar globalmente
const GLOBAL_IGNORE = [
  'node_modules',
  '.git',
  '.claude',
];

// ─── helpers ──────────────────────────────────────────────────────────────────

/**
 * Extrai frontmatter YAML de um arquivo .md/.mdx.
 * Suporta o formato clássico delimitado por ---.
 * Suporta também campos declarados com > **Campo:** valor (formato PRD).
 *
 * @param {string} content
 * @returns {Record<string, string>}
 */
function extractFrontmatter(content) {
  const data = {};

  // Formato YAML clássico: --- \n campo: valor \n ---
  const yamlMatch = content.match(/^---\r?\n([\s\S]*?)\r?\n---/m);
  if (yamlMatch) {
    const lines = yamlMatch[1].split(/\r?\n/);
    for (const line of lines) {
      const kv = line.match(/^(\S[^:]*?)\s*:\s*(.+)$/);
      if (kv) {
        data[kv[1].trim()] = kv[2].trim();
      }
    }
  }

  // Formato PRD em blockquote: > **Campo:** valor
  // Ex: > **Status:** 🟡 Rascunho
  // Ex: > **Prioridade:** P1
  // Nota: o colon fica dentro do bold: **Campo:** valor
  const blockquoteRe = /^>\s+\*\*([^*:]+):\*\*\s*(.+)$/gm;
  let m;
  while ((m = blockquoteRe.exec(content)) !== null) {
    const key = m[1].trim();
    const val = m[2].trim();
    if (val) data[key] = val;
  }

  return data;
}

/**
 * Verifica se um filename respeita a lista de prefixos.
 * Retorna true se nenhum prefixo está definido, ou se o arquivo começa com um deles.
 */
function checkPrefix(filename, allowedPrefixes) {
  if (!allowedPrefixes || allowedPrefixes.length === 0) return true;
  return allowedPrefixes.some((p) => filename.startsWith(p));
}

/**
 * Verifica se a extensão do arquivo está na lista.
 */
function checkExtension(filename, allowedExtensions) {
  if (!allowedExtensions || allowedExtensions.length === 0) return true;
  const ext = nodePath.extname(filename);
  return allowedExtensions.includes(ext);
}

/**
 * Verifica se todos os campos obrigatórios estão presentes e não vazios no frontmatter.
 */
function checkFrontmatter(content, requiredFields) {
  if (!requiredFields || requiredFields.length === 0) return { ok: true, missing: [] };
  const fm = extractFrontmatter(content);
  const missing = requiredFields.filter((f) => {
    const val = fm[f];
    return val === undefined || val === null || val === '' || val === 'null';
  });
  return { ok: missing.length === 0, missing };
}

/**
 * Descobre todos os .conventions.yml no projeto recursivamente.
 * Retorna lista de { dir: string (absoluto), conventions: object }.
 */
async function discoverConventions(rootDir) {
  const results = [];

  async function walk(dir) {
    let entries;
    try {
      entries = await fsPromises.readdir(dir, { withFileTypes: true });
    } catch {
      return;
    }

    // Verifica se existe .conventions.yml neste diretório
    const conventionsFile = nodePath.join(dir, '.conventions.yml');
    try {
      await fsPromises.access(conventionsFile);
      const conventions = await readYaml(conventionsFile);
      if (conventions && typeof conventions === 'object') {
        results.push({ dir, conventions });
      }
    } catch {
      // Sem .conventions.yml aqui — continua
    }

    // Recursa em subdiretórios
    for (const entry of entries) {
      if (!entry.isDirectory()) continue;
      if (GLOBAL_IGNORE.includes(entry.name)) continue;
      if (entry.name.startsWith('.')) continue;
      await walk(nodePath.join(dir, entry.name));
    }
  }

  await walk(rootDir);
  return results;
}

// ─── plugin ──────────────────────────────────────────────────────────────────

export default {
  name: 'check-conventions',
  description: 'Valida que arquivos respeitam .conventions.yml do diretório (prefixo, frontmatter, extensão)',
  severity: 'warn',
  when: ['manual', 'pre-commit'],

  async run({ log, paths }) {
    const root = paths.root;
    const errors = [];
    const openQuestions = [];

    log.info('Descobrindo .conventions.yml no projeto...');
    const conventionsDirs = await discoverConventions(root);

    if (conventionsDirs.length === 0) {
      log.info('Nenhum .conventions.yml encontrado no projeto.');
      return {
        ok: true,
        message: 'Nenhum .conventions.yml encontrado — nada a validar',
        fix_hint: null,
        details: [],
        open_questions: [],
      };
    }

    log.info(`${conventionsDirs.length} diretório(s) com convenções encontrado(s).`);

    for (const { dir, conventions } of conventionsDirs) {
      const {
        allowed_prefixes,
        required_frontmatter,
        allowed_extensions,
      } = conventions;

      // Lista apenas arquivos diretos do diretório (não recursivo)
      let entries;
      try {
        entries = await fsPromises.readdir(dir, { withFileTypes: true });
      } catch {
        openQuestions.push(`${dir}: erro ao listar diretório`);
        continue;
      }

      for (const entry of entries) {
        if (!entry.isFile()) continue;

        const filename = entry.name;
        const relPath = nodePath.relative(root, nodePath.join(dir, filename)).replace(/\\/g, '/');

        // Ignora arquivos de configuração ocultos
        if (filename.startsWith('.')) continue;

        // 1. Verificação de extensão
        if (!checkExtension(filename, allowed_extensions)) {
          errors.push(
            `${relPath}: extensao invalida (permitidas: ${allowed_extensions.join(', ')})`
          );
          continue; // Não faz mais verificações para este arquivo
        }

        // 2. Verificação de prefixo
        if (!checkPrefix(filename, allowed_prefixes)) {
          errors.push(
            `${relPath}: prefixo invalido (esperado: ${allowed_prefixes.join(' | ')})`
          );
        }

        // 3. Verificação de frontmatter (apenas para .md e .mdx)
        const ext = nodePath.extname(filename);
        if ((ext === '.md' || ext === '.mdx') && required_frontmatter && required_frontmatter.length > 0) {
          let content;
          try {
            content = await readText(nodePath.join(dir, filename));
          } catch {
            openQuestions.push(`${relPath}: erro ao ler arquivo para validar frontmatter`);
            continue;
          }

          const { ok: fmOk, missing } = checkFrontmatter(content, required_frontmatter);
          if (!fmOk) {
            errors.push(
              `${relPath}: frontmatter faltando campo(s): ${missing.join(', ')}`
            );
          }
        }
      }
    }

    // required_files: conjunto canônico por FEATURE. Uma "feature" é qualquer pasta
    // (recursiva, sob o dir do .conventions.yml) que contenha o arquivo-âncora
    // (default prd.md). Ela deve conter todos os required_files. Pastas-grupo (sem
    // âncora) e `_template`/ocultas são ignoradas. Não bloqueia (severity: warn).
    for (const { dir, conventions } of conventionsDirs) {
      const reqFiles = conventions.required_files;
      if (!Array.isArray(reqFiles) || reqFiles.length === 0) continue;
      const anchor = conventions.required_files_anchor || 'prd.md';
      const stack = [dir];
      while (stack.length) {
        const d = stack.pop();
        let ents;
        try {
          ents = await fsPromises.readdir(d, { withFileTypes: true });
        } catch {
          continue;
        }
        const fileNames = new Set(ents.filter((e) => e.isFile()).map((e) => e.name));
        if (fileNames.has(anchor)) {
          const missing = reqFiles.filter((f) => !fileNames.has(f));
          if (missing.length) {
            const rel = nodePath.relative(root, d).replace(/\\/g, '/');
            errors.push(`${rel}/: faltam ${missing.join(', ')}`);
          }
        }
        for (const e of ents) {
          if (!e.isDirectory()) continue;
          if (e.name.startsWith('_') || e.name.startsWith('.') || GLOBAL_IGNORE.includes(e.name)) continue;
          stack.push(nodePath.join(d, e.name));
        }
      }
    }

    log.info(`${errors.length} violacao(oes) encontrada(s).`);

    if (errors.length > 0) {
      return {
        ok: false,
        message: `${errors.length} arquivo(s) violam convencoes`,
        fix_hint: 'verificar prefixo, frontmatter e extensao conforme .conventions.yml do diretorio',
        details: [
          ...errors,
          '',
          pickForContext('revisao', { mode: 'short' }),
        ],
        open_questions: openQuestions,
      };
    }

    return {
      ok: true,
      message: 'Todos os arquivos respeitam as convencoes',
      fix_hint: null,
      details: [],
      open_questions: openQuestions,
    };
  },
};
