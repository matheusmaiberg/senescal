/**
 * build make api-json — Gera public/api/posts.json (blog).
 *
 * (As APIs de categoria de turismo saíram — a pousada não tem catálogo de
 * praias/trilhas. O conteúdo é o blog.)
 *
 * Comando: prismanage build make api-json
 */

import nodePath from 'node:path';
import { writeJson } from '#lib/fs';
import { APP_DIST, APP_PUBLIC, APP_BLOG } from '../../utils/paths.mjs';
import fsSync from 'node:fs';

// ─── helpers ─────────────────────────────────────────────────────────────────

/**
 * Parseia frontmatter de MDX (export const frontmatter = { ... }) com regex.
 * Suporta valor na mesma linha ou na próxima (indentação 4).
 */
function parseMdxFrontmatter(content) {
  const match = content.match(/export\s+const\s+frontmatter\s*=\s*\{([\s\S]*?)\n\};/);
  if (!match) return null;
  const block = match[1].replace(/:\s*\n\s{4,}(['"`])/g, ': $1');
  const fm = {};
  const fieldRe = /^\s{2}(\w+):\s*(['"`])([\s\S]*?)\2,?\s*$/gm;
  let m;
  while ((m = fieldRe.exec(block)) !== null) {
    fm[m[1]] = m[3].replace(/\n\s*/g, ' ').trim();
  }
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
      const fm = parseMdxFrontmatter(fsSync.readFileSync(nodePath.join(blogDir, f), 'utf-8')) || {};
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
  description: 'Gera public/api/posts.json com os posts publicados do blog',
  when: ['post-build', 'manual'],

  async run(ctx) {
    const { log } = ctx;

    const blogPosts = getBlogPosts();
    log.info(`${blogPosts.length} post(s) publicado(s)`);

    const apiDir = nodePath.join(getOutDir(), 'api');
    fsSync.mkdirSync(apiDir, { recursive: true });

    const postsPath = nodePath.join(apiDir, 'posts.json');
    await writeJson(postsPath, { count: blogPosts.length, data: blogPosts });
    log.success(`api/posts.json (${blogPosts.length} posts)`);

    return {
      ok: true,
      result: 'created',
      path: apiDir,
      message: `api/posts.json gerado (${blogPosts.length} posts)`,
      details: ['api/posts.json'],
    };
  },
};
