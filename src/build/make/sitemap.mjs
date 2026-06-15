/**
 * build make sitemap — Gera dist/sitemap.xml
 *
 * Lê posts publicados e rotas estáticas, gera sitemap multilíngue.
 * Referência: scripts/src/factories/sitemap.mjs
 *
 * Comando: prismanage build make sitemap
 */

import nodePath from 'node:path';
import { writeText } from '#lib/fs';
import { generateSitemap } from '../../factories/sitemap.mjs';
import { SITE, CATEGORIES, LANGS } from '../../config/index.mjs';
import { APP_DIST, APP_PUBLIC, APP_DATA, APP_BLOG } from '../../utils/paths.mjs';
import fsSync from 'node:fs';

// ─── helpers ─────────────────────────────────────────────────────────────────

function loadJsonSync(filePath) {
  try {
    return JSON.parse(fsSync.readFileSync(filePath, 'utf-8'));
  } catch {
    return [];
  }
}

function getBlogSlugs() {
  if (!fsSync.existsSync(APP_BLOG)) return [];
  // Posts PT são canônicos — lê apenas do subdiretório pt/
  const ptDir = nodePath.join(APP_BLOG, 'pt');
  const dir = fsSync.existsSync(ptDir) ? ptDir : APP_BLOG;

  return fsSync
    .readdirSync(dir)
    .filter((f) => f.endsWith('.mdx'))
    .map((f) => f.replace('.mdx', ''));
}

function buildRoutes() {
  const baseRoutes = [
    '/',
    '/guia-completo',
    '/experiencias',
    '/o-que-fazer',
    '/como-chegar',
    '/blog',
  ];

  const routes = [...baseRoutes];

  // Entidades por categoria
  for (const [cat, file] of Object.entries(CATEGORIES)) {
    routes.push(`/${cat}`);
    const dataPath = nodePath.join(APP_DATA, `${file}.json`);
    const items = loadJsonSync(dataPath);
    for (const item of items) {
      if (item.status === 'published' && item.handle) {
        routes.push(`/${cat}/${item.handle}`);
      }
    }
  }

  // Blog posts
  for (const slug of getBlogSlugs()) {
    routes.push(`/blog/${slug}`);
  }

  return [...new Set(routes)];
}

function getOutDir() {
  return fsSync.existsSync(APP_DIST) ? APP_DIST : APP_PUBLIC;
}

// ─── plugin ──────────────────────────────────────────────────────────────────

export default {
  name: 'build-make-sitemap',

  description: 'Gera dist/sitemap.xml multilíngue com todas as rotas publicadas',

  when: ['post-build', 'manual'],

  async run(ctx) {
    const { log } = ctx;

    const routes = buildRoutes();
    log.info(`${routes.length} rota(s) coletada(s)`);

    const xml = generateSitemap(routes, { baseUrl: SITE.url, langs: LANGS });

    const outDir = getOutDir();
    const outPath = nodePath.join(outDir, 'sitemap.xml');
    const fileExists = fsSync.existsSync(outPath);

    await writeText(outPath, xml);

    const resultType = fileExists ? 'overwritten' : 'created';
    log.success(`sitemap.xml ${resultType}: ${outPath}`);

    return {
      ok: true,
      result: resultType,
      path: outPath,
      message: `sitemap.xml ${resultType === 'overwritten' ? 'sobrescrito' : 'criado'} com ${routes.length} rota(s)`,
      details: [
        `Total URLs: ${routes.length + routes.length * LANGS.length}`,
        `Idiomas: pt-BR + ${LANGS.join(', ')}`,
        `Diretório: ${outDir}`,
      ],
    };
  },
};
