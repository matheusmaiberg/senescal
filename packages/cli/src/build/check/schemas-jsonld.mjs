/**
 * build check schemas-jsonld — Valida schemas JSON-LD em arquivos HTML
 *
 * Varre arquivos HTML em app/dist/, extrai blocos <script type="application/ld+json">
 * e valida: @context presente, @type presente, sem {} vazio, sem campo null.
 *
 * severity: 'error' — schema inválido pode prejudicar SEO
 * when: ['post-build']
 *
 * Comando: prismanage build check schemas-jsonld
 */

import nodePath from 'node:path';
import { glob } from '#lib/fs';
import { APP_DIST } from '../../utils/paths.mjs';
import fsSync from 'node:fs';
import { pickForContext } from '#lib/elicitation';

// ─── helpers ─────────────────────────────────────────────────────────────────

/**
 * Extrai todos os blocos JSON-LD de um arquivo HTML.
 * @param {string} html
 * @returns {string[]} — conteúdo bruto de cada bloco
 */
function extractJsonLdBlocks(html) {
  const blocks = [];
  const re = /<script\s[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi;
  let match;
  while ((match = re.exec(html)) !== null) {
    blocks.push(match[1].trim());
  }
  return blocks;
}

/**
 * Valida um objeto JSON-LD (ou array de objetos).
 * Retorna array de erros encontrados.
 */
function validateJsonLd(data, context) {
  const errors = [];

  if (Array.isArray(data)) {
    for (let i = 0; i < data.length; i++) {
      const subErrors = validateJsonLd(data[i], `${context}[${i}]`);
      errors.push(...subErrors);
    }
    return errors;
  }

  if (!data || typeof data !== 'object') {
    errors.push(`${context}: valor não é objeto`);
    return errors;
  }

  // Verifica @context
  if (!data['@context']) {
    errors.push(`${context}: campo "@context" ausente`);
  }

  // Verifica @type
  if (!data['@type']) {
    errors.push(`${context}: campo "@type" ausente`);
  }

  // Verifica campos null
  for (const [key, val] of Object.entries(data)) {
    if (val === null) {
      errors.push(`${context}: campo "${key}" é null`);
    }
  }

  // Verifica objeto vazio {} em campos relevantes (exclui o próprio root)
  for (const [key, val] of Object.entries(data)) {
    if (key.startsWith('@')) continue;
    if (
      val !== null &&
      typeof val === 'object' &&
      !Array.isArray(val) &&
      Object.keys(val).length === 0
    ) {
      errors.push(`${context}: campo "${key}" é objeto vazio {}`);
    }
  }

  return errors;
}

// ─── plugin ──────────────────────────────────────────────────────────────────

export default {
  name: 'build-check-schemas-jsonld',

  description: 'Valida blocos JSON-LD em HTML: @context, @type, sem null, sem {} vazio',

  severity: 'error',

  when: ['post-build'],

  async run(ctx) {
    const { log } = ctx;

    const distDir = APP_DIST;

    if (!fsSync.existsSync(distDir)) {
      return {
        ok: false,
        message: 'Diretório dist não encontrado — execute o build primeiro',
        fix_hint: 'Execute: node prismanage/bin/prismanage.mjs build run prerender (ou npm run build)',
        details: [`Caminho esperado: ${distDir}`],
      };
    }

    // Varre todos os HTML em dist/
    const htmlFiles = await glob('**/*.html', { cwd: distDir });
    log.info(`${htmlFiles.length} arquivo(s) HTML encontrado(s) em dist/`);

    if (htmlFiles.length === 0) {
      return {
        ok: true,
        message: 'Nenhum arquivo HTML encontrado em dist/ — nada a verificar',
        details: [`Diretório: ${distDir}`],
        open_questions: ['O build foi executado? Esperado: app/dist/*.html'],
      };
    }

    const errors = [];
    const details = [];
    let totalBlocks = 0;
    let filesWithSchema = 0;

    for (const relPath of htmlFiles) {
      const fullPath = nodePath.join(distDir, relPath);
      let html;
      try {
        html = fsSync.readFileSync(fullPath, 'utf-8');
      } catch (err) {
        errors.push(`${relPath}: erro ao ler arquivo — ${err.message}`);
        continue;
      }

      const blocks = extractJsonLdBlocks(html);
      if (blocks.length === 0) continue;

      filesWithSchema++;
      totalBlocks += blocks.length;

      for (let i = 0; i < blocks.length; i++) {
        const blockLabel = `${relPath}#ld+json[${i}]`;
        let parsed;

        try {
          parsed = JSON.parse(blocks[i]);
        } catch (err) {
          errors.push(`${blockLabel}: JSON inválido — ${err.message}`);
          continue;
        }

        const blockErrors = validateJsonLd(parsed, blockLabel);
        errors.push(...blockErrors);
      }
    }

    log.info(`${filesWithSchema} arquivo(s) com JSON-LD, ${totalBlocks} bloco(s) total`);

    if (errors.length > 0) {
      details.push(`${htmlFiles.length} HTML analisado(s), ${totalBlocks} bloco(s) JSON-LD`);
      return {
        ok: false,
        message: `${errors.length} problema(s) encontrado(s) em schemas JSON-LD`,
        fix_hint:
          'Corrija os schemas nos componentes React que emitem <script type="application/ld+json">. Campos obrigatórios: @context, @type. Remova campos null e objetos vazios {}.',
        details: [
          ...details,
          ...errors,
          '',
          pickForContext('validacao', { mode: 'short' }),
        ],
      };
    }

    return {
      ok: true,
      message: `${totalBlocks} schema(s) JSON-LD válido(s) em ${filesWithSchema} arquivo(s)`,
      fix_hint: null,
      details: [
        `${htmlFiles.length} HTML analisado(s)`,
        `${filesWithSchema} com JSON-LD`,
        `${totalBlocks} bloco(s) válido(s)`,
      ],
    };
  },
};
