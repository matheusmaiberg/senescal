/**
 * build make api-json — Gera public/api/posts.json e public/api/<categoria>.json
 *
 * Lê dados de app/src/data/ e gera arquivos JSON estáticos em public/api/.
 * Referências:
 *   - scripts/src/factories/api-json.mjs
 *   - scripts/app/build/api-json-factory.mjs
 *
 * Comando: prismanage build make api-json
 */

import nodePath from 'node:path';
import { writeJson } from '#lib/fs';
import { generateApiJson } from '../../factories/api-json.mjs';
import { CATEGORIES } from '../../config/index.mjs';
import { APP_DATA, APP_DIST, APP_PUBLIC, APP_BLOG } from '../../utils/paths.mjs';
import fsSync from 'node:fs';

// ─── helpers ─────────────────────────────────────────────────────────────────

function loadJsonSync(filePath) {
  try {
    return JSON.parse(fsSync.readFileSync(filePath, 'utf-8'));
  } catch {
    return [];
  }
}

/**
 * Parseia frontmatter de MDX (estilo JS: export const frontmatter = { ... })
 * Extrai campos com regex — sem eval.
 * Suporta valores de string na mesma linha ou na próxima linha (indentação 4).
 */
function parseMdxFrontmatter(content) {
  // Extrai o bloco do frontmatter
  const match = content.match(/export\s+const\s+frontmatter\s*=\s*\{([\s\S]*?)\n\};/);
  if (!match) return null;

  // Normaliza o bloco: une linhas onde o valor está na próxima linha
  // Padrão: "  key:\n    'value'," → "  key: 'value',"
  const block = match[1].replace(/:\s*\n\s{4,}(['"`])/g, ': $1');

  const fm = {};

  // Extrai pares chave: 'valor' ou chave: "valor" (mesma linha)
  const fieldRe = /^\s{2}(\w+):\s*(['"`])([\s\S]*?)\2,?\s*$/gm;
  let m;
  while ((m = fieldRe.exec(block)) !== null) {
    fm[m[1]] = m[3].replace(/\n\s*/g, ' ').trim();
  }

  // Extrai campos sem aspas (true, false, datas)
  const noQuoteRe = /^\s{2}(\w+):\s*([^'"`\n{[\],][^,\n]*?),?\s*$/gm;
  while ((m = noQuoteRe.exec(block)) !== null) {
    if (!fm[m[1]]) {
      const val = m[2].trim();
      if (val === 'true') fm[m[1]] = true;
      else if (val === 'false') fm[m[1]] = false;
      else if (val !== '') fm[m[1]] = val;
    }
  }

  return fm;
}

function getBlogPosts() {
  if (!fsSync.existsSync(APP_BLOG)) return [];
  const ptDir = nodePath.join(APP_BLOG, 'pt');
  const blogDir = fsSync.existsSync(ptDir) ? ptDir : APP_BLOG;

  return fsSync
    .readdirSync(blogDir)
    .filter((f) => f.endsWith('.mdx'))
    .map((f) => {
      const slug = f.replace('.mdx', '');
      const raw = fsSync.readFileSync(nodePath.join(blogDir, f), 'utf-8');
      const fm = parseMdxFrontmatter(raw) || {};
      return {
        slug,
        title: fm.title || slug,
        description: fm.excerpt || fm.description || '',
        category: fm.category || '',
        publishedAt: fm.publishedAt || null,
        coverImage: fm.coverImage || null,
        readingTime: fm.readingTime || null,
        author: fm.author || null,
        status: fm.draft === true ? 'draft' : 'published',
      };
    })
    .filter((p) => p.status === 'published');
}

function getOutDir() {
  return fsSync.existsSync(APP_DIST) ? APP_DIST : APP_PUBLIC;
}

// ─── plugin ──────────────────────────────────────────────────────────────────

export default {
  name: 'build-make-api-json',

  description: 'Gera public/api/*.json com entidades e posts publicados',

  when: ['post-build', 'manual'],

  async run(ctx) {
    const { log } = ctx;

    // Categorias de entidades
    const categories = Object.entries(CATEGORIES).map(([, file]) => ({
      name: file,
      data: loadJsonSync(nodePath.join(APP_DATA, `${file}.json`)),
    }));

    // Blog posts
    const blogPosts = getBlogPosts();
    log.info(`${blogPosts.length} post(s) publicado(s) encontrado(s)`);

    // Gera JSON de entidades
    const entityResult = generateApiJson(categories);

    const outDir = getOutDir();
    const apiDir = nodePath.join(outDir, 'api');
    fsSync.mkdirSync(apiDir, { recursive: true });

    const written = [];

    // Escreve arquivos por categoria
    for (const [name, data] of Object.entries(entityResult)) {
      const filePath = nodePath.join(apiDir, `${name}.json`);
      await writeJson(filePath, data);
      log.success(`api/${name}.json (${data.count} items)`);
      written.push(`api/${name}.json`);
    }

    // Escreve posts.json
    const postsData = {
      count: blogPosts.length,
      data: blogPosts,
    };
    const postsPath = nodePath.join(apiDir, 'posts.json');
    await writeJson(postsPath, postsData);
    log.success(`api/posts.json (${blogPosts.length} posts)`);
    written.push('api/posts.json');

    return {
      ok: true,
      result: 'created',
      path: apiDir,
      message: `${written.length} arquivo(s) JSON gerado(s) em api/`,
      details: written,
    };
  },
};
