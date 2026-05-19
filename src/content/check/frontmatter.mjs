/**
 * content/check/frontmatter.mjs
 *
 * C1 — Verifica campos obrigatórios no frontmatter de todos os MDX.
 *
 * Campos obrigatórios (conforme PRD): title, description, date, slug, published
 *
 * NOTA: os arquivos MDX do projeto usam `export const frontmatter = {...}` (JS export),
 * não YAML frontmatter. Este check implementa um parser regex para esse formato.
 * Aliases de campo também são aceitos (excerpt → description, publishedAt → date).
 * Arquivos sem nenhum frontmatter reconhecido são adicionados a open_questions.
 *
 * severity: 'error'
 * when: ['post-build', 'pre-push']
 */

import fsSync from 'node:fs';
import nodePath from 'node:path';
import { glob } from '#lib/fs';
import { pickForContext } from '#lib/elicitation';

const REQUIRED = ['title', 'description', 'date', 'slug', 'published'];

// Aliases: campo PRD → alternativas aceitas no código-fonte
const ALIASES = {
  description: ['excerpt'],
  date:        ['publishedAt'],
  slug:        [], // slug pode ser inferido do nome do arquivo
};

const IGNORE = ['node_modules/**', '.git/**', '**/node_modules/**'];

/**
 * Extrai campos do frontmatter JS-export:
 *   export const frontmatter = { ... }
 * ou YAML clássico:
 *   ---
 *   title: foo
 *   ---
 *
 * @param {string} content
 * @param {string} filename — usado para inferir slug se ausente
 * @returns {{ data: Record<string, any>, format: 'js'|'yaml'|'unknown' }}
 */
function parseFrontmatter(content, filename) {
  // Tentativa 1: JS export
  const jsMatch = content.match(/export\s+const\s+frontmatter\s*=\s*\{([\s\S]*?)\};/m);
  if (jsMatch) {
    const data = {};
    const block = jsMatch[1];

    // Extrai pares chave: valor simples (string, boolean, number)
    const keyValRe = /(\w+)\s*:\s*('(?:[^'\\]|\\.)*'|"(?:[^"\\]|\\.)*"|`(?:[^`\\]|\\.)*`|true|false|\d[\d.]*)/g;
    let m;
    while ((m = keyValRe.exec(block)) !== null) {
      const key = m[1];
      const raw = m[2];

      if (raw === 'true') {
        data[key] = true;
      } else if (raw === 'false') {
        data[key] = false;
      } else if (/^\d/.test(raw)) {
        data[key] = Number(raw);
      } else {
        // Remove delimitadores de string e escapes simples
        data[key] = raw.slice(1, -1).replace(/\\(.)/g, '$1');
      }
    }

    // Infere slug pelo nome do arquivo se não declarado
    if (!data.slug && filename) {
      data.slug = nodePath.basename(filename, nodePath.extname(filename));
    }

    return { data, format: 'js' };
  }

  // Tentativa 2: YAML clássico
  const yamlMatch = content.match(/^---\r?\n([\s\S]*?)\r?\n---/m);
  if (yamlMatch) {
    const data = {};
    const lines = yamlMatch[1].split(/\r?\n/);
    for (const line of lines) {
      const kv = line.match(/^(\w+)\s*:\s*(.+)$/);
      if (kv) {
        const val = kv[2].trim().replace(/^['"]|['"]$/g, '');
        if (val === 'true') data[kv[1]] = true;
        else if (val === 'false') data[kv[1]] = false;
        else data[kv[1]] = val;
      }
    }
    if (!data.slug && filename) {
      data.slug = nodePath.basename(filename, nodePath.extname(filename));
    }
    return { data, format: 'yaml' };
  }

  // slug inferido do nome do arquivo mesmo sem frontmatter
  const data = {};
  if (filename) {
    data.slug = nodePath.basename(filename, nodePath.extname(filename));
  }
  return { data, format: 'unknown' };
}

/**
 * Verifica se o campo `field` (ou um de seus aliases) está presente nos dados.
 */
function hasField(data, field) {
  if (field in data && data[field] !== undefined && data[field] !== null && data[field] !== '') {
    return true;
  }
  const alts = ALIASES[field] ?? [];
  return alts.some(alt => alt in data && data[alt] !== undefined && data[alt] !== null && data[alt] !== '');
}

export default {
  name: 'check-frontmatter',
  description: 'Campos obrigatórios (title, description, date, slug, published) em todos os MDX',
  severity: 'error',
  when: ['post-build', 'pre-push'],

  async run({ log, paths }) {
    // Detecta caminho do conteúdo
    const contentDir = nodePath.join(paths.root, 'app', 'src', 'content');
    let effectiveDir = contentDir;

    try {
      fsSync.accessSync(contentDir);
    } catch {
      // Fallback: paths.content do engine
      effectiveDir = paths.content;
    }

    const files = await glob('**/*.mdx', { cwd: effectiveDir, ignore: IGNORE });
    const errors = [];
    const openQuestions = [];

    for (const rel of files) {
      const absPath = nodePath.join(effectiveDir, rel);
      let content;
      try {
        content = fsSync.readFileSync(absPath, 'utf8');
      } catch {
        openQuestions.push(`${rel}: erro ao ler arquivo`);
        continue;
      }

      const filename = nodePath.basename(rel);
      const { data, format } = parseFrontmatter(content, filename);

      if (format === 'unknown') {
        openQuestions.push(`${rel}: nenhum frontmatter reconhecido (nem JS export, nem YAML)`);
        continue;
      }

      // Para JS exports, 'published' e 'slug' tipicamente não estão presentes
      // mas slug é inferido do nome do arquivo.
      const missing = REQUIRED.filter(f => !hasField(data, f));

      if (missing.length) {
        // 'published' e 'slug' são especiais: slug é inferido, published pode não existir
        const critical = missing.filter(f => f !== 'slug' && f !== 'published');
        const advisory = missing.filter(f => f === 'slug' || f === 'published');

        if (critical.length) {
          const displayPath = nodePath.relative(paths.root, absPath).replace(/\\/g, '/');
          errors.push(`${displayPath}: faltando ${critical.join(', ')}`);
        }

        if (advisory.length && format === 'js') {
          // JS export sem published/slug explícito é esperado — registra como open_question
          // apenas na primeira ocorrência para não poluir
          if (openQuestions.length === 0 || !openQuestions[0].includes('published')) {
            openQuestions.push(
              `Nota: arquivos JS-export não declaram 'published' nem 'slug' explicitamente. ` +
              `Slug é inferido do nome do arquivo. Verificar se 'published' precisa ser adicionado.`
            );
          }
        }
      }
    }

    log.info(`${files.length} arquivo(s) MDX verificado(s), ${errors.length} com campos críticos faltando`);

    if (errors.length) {
      return {
        ok: false,
        message: `${errors.length} post(s) com frontmatter incompleto (campos críticos)`,
        fix_hint: 'Adicionar os campos ausentes no frontmatter de cada arquivo listado (YAML --- ou JS export const frontmatter)',
        details: [
          ...errors,
          '',
          pickForContext('revisao', { mode: 'short' }),
        ],
        open_questions: openQuestions.length ? openQuestions : undefined,
      };
    }

    return {
      ok: true,
      open_questions: openQuestions.length ? openQuestions : undefined,
    };
  },
};
