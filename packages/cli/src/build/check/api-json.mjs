/**
 * build check api-json — Valida arquivos JSON em public/api/
 *
 * Lê todos os *.json em public/api/ e verifica:
 *   - JSON válido (parse sem erro)
 *   - Cada entrada de .data[] tem slug, title, description
 *
 * severity: 'warn' — dado incompleto não quebra o site imediatamente
 * when: ['manual']
 *
 * Comando: prismanage build check api-json
 */

import nodePath from 'node:path';
import { glob } from '#lib/fs';
import { APP_DIST, APP_PUBLIC } from '../../utils/paths.mjs';
import fsSync from 'node:fs';
import { pickForContext } from '#lib/elicitation';

// ─── helpers ─────────────────────────────────────────────────────────────────

/**
 * Retorna o caminho do diretório api/ que existir.
 * Prioridade: dist/api/ → public/api/
 */
function findApiDir() {
  const distApi = nodePath.join(APP_DIST, 'api');
  if (fsSync.existsSync(distApi)) return distApi;

  const pubApi = nodePath.join(APP_PUBLIC, 'api');
  if (fsSync.existsSync(pubApi)) return pubApi;

  return null;
}

/**
 * Valida que cada entry no array .data[] tem slug, title e description.
 * Retorna lista de problemas.
 */
function validateEntries(data, fileName) {
  const problems = [];

  // O schema esperado: { count: N, data: [...] }
  if (!data || typeof data !== 'object') {
    problems.push(`${fileName}: conteúdo não é objeto JSON`);
    return problems;
  }

  // posts.json pode não ter .count/.data — aceita array direto ou { count, data }
  let entries;
  if (Array.isArray(data)) {
    entries = data;
  } else if (Array.isArray(data.data)) {
    entries = data.data;

    // Verifica consistência de count
    if (typeof data.count === 'number' && data.count !== entries.length) {
      problems.push(`${fileName}: count=${data.count} mas data tem ${entries.length} entrada(s)`);
    }
  } else {
    // Arquivo sem .data[] — avisa mas não considera erro se é vazio
    if (Object.keys(data).length > 0) {
      problems.push(`${fileName}: campo "data" ausente ou não é array`);
    }
    return problems;
  }

  const REQUIRED_FIELDS = ['title', 'description'];

  for (let i = 0; i < entries.length; i++) {
    const entry = entries[i];
    if (!entry || typeof entry !== 'object') {
      problems.push(`${fileName}[${i}]: entrada não é objeto`);
      continue;
    }

    // Aceita slug ou handle como identificador (posts usam slug, entidades usam handle)
    const id = entry.slug ?? entry.handle ?? '?';
    if (!entry.slug && !entry.handle) {
      problems.push(`${fileName}[${i}]: identificador ausente (esperado: slug ou handle)`);
    }

    for (const field of REQUIRED_FIELDS) {
      if (!entry[field] || entry[field] === '') {
        problems.push(`${fileName}[${i}]: campo "${field}" ausente ou vazio (id=${id})`);
      }
    }
  }

  return problems;
}

// ─── plugin ──────────────────────────────────────────────────────────────────

export default {
  name: 'build-check-api-json',

  description: 'Valida public/api/*.json: JSON válido, cada entry tem slug, title, description',

  severity: 'warn',

  when: ['manual'],

  async run(ctx) {
    const { log } = ctx;

    const apiDir = findApiDir();

    if (!apiDir) {
      return {
        ok: false,
        message: 'Diretório api/ não encontrado',
        fix_hint: 'Execute: node prismanage/bin/prismanage.mjs build make api-json',
        details: [
          `Procurado em: ${APP_DIST}/api/`,
          `Procurado em: ${APP_PUBLIC}/api/`,
        ],
      };
    }

    log.info(`Verificando arquivos em: ${apiDir}`);

    // Lista todos os JSON no diretório
    const jsonFiles = await glob('*.json', { cwd: apiDir });
    log.info(`${jsonFiles.length} arquivo(s) JSON encontrado(s)`);

    if (jsonFiles.length === 0) {
      return {
        ok: false,
        message: 'Nenhum arquivo JSON encontrado em api/',
        fix_hint: 'Execute: node prismanage/bin/prismanage.mjs build make api-json',
        details: [`Diretório: ${apiDir}`],
      };
    }

    const errors = [];
    const warnings = [];
    const details = [];
    let totalEntries = 0;

    for (const relPath of jsonFiles) {
      const fullPath = nodePath.join(apiDir, relPath);
      let raw;

      try {
        raw = fsSync.readFileSync(fullPath, 'utf-8');
      } catch (err) {
        errors.push(`${relPath}: erro ao ler — ${err.message}`);
        continue;
      }

      let parsed;
      try {
        parsed = JSON.parse(raw);
      } catch (err) {
        errors.push(`${relPath}: JSON inválido — ${err.message}`);
        continue;
      }

      const entryCount = Array.isArray(parsed)
        ? parsed.length
        : Array.isArray(parsed?.data)
        ? parsed.data.length
        : 0;

      totalEntries += entryCount;
      details.push(`${relPath}: ${entryCount} entrada(s)`);

      const fileProblems = validateEntries(parsed, relPath);
      errors.push(...fileProblems);
    }

    log.info(`Total: ${totalEntries} entrada(s) em ${jsonFiles.length} arquivo(s)`);

    if (errors.length > 0) {
      return {
        ok: false,
        message: `${errors.length} problema(s) encontrado(s) em api/*.json`,
        fix_hint:
          'Verifique as factories de dados e regenere: node prismanage/bin/prismanage.mjs build make api-json',
        details: [
          ...details,
          '',
          'Problemas:',
          ...errors,
          '',
          pickForContext('validacao', { mode: 'short' }),
        ],
      };
    }

    return {
      ok: true,
      message: `${jsonFiles.length} arquivo(s) JSON válido(s), ${totalEntries} entrada(s) verificada(s)`,
      fix_hint: null,
      details: [
        `Diretório: ${apiDir}`,
        ...details,
      ],
    };
  },
};
