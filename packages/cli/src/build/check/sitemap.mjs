/**
 * build check sitemap — Verifica integridade do sitemap.xml
 *
 * Lê dist/sitemap.xml e compara com slugs de posts publicados.
 * Detecta URLs no sitemap sem post correspondente.
 *
 * severity: 'warn' — sitemap desatualizado não quebra o site
 * when: ['post-build']
 *
 * Comando: prismanage build check sitemap
 */

import nodePath from 'node:path';
import { readText } from '#lib/fs';
import { pickForContext } from '#lib/elicitation';
import { SITE } from '../../config/index.mjs';
import { APP_DIST, APP_PUBLIC, APP_BLOG } from '../../utils/paths.mjs';
import fsSync from 'node:fs';

// ─── helpers ─────────────────────────────────────────────────────────────────

/**
 * Extrai todas as URLs <loc> de um sitemap XML.
 */
function extractSitemapUrls(xml) {
  const urls = [];
  const re = /<loc>(.*?)<\/loc>/g;
  let match;
  while ((match = re.exec(xml)) !== null) {
    urls.push(match[1].trim());
  }
  return urls;
}

/**
 * Parseia frontmatter de MDX (estilo JS: export const frontmatter = { ... })
 * Retorna { draft: boolean }
 */
function parseMdxDraft(content) {
  return /draft:\s*true/.test(content);
}

/**
 * Retorna slugs de posts PT publicados (sem `draft: true`).
 */
function getPublishedBlogSlugs() {
  if (!fsSync.existsSync(APP_BLOG)) return [];
  const ptDir = nodePath.join(APP_BLOG, 'pt');
  const dir = fsSync.existsSync(ptDir) ? ptDir : APP_BLOG;

  return fsSync
    .readdirSync(dir)
    .filter((f) => f.endsWith('.mdx'))
    .filter((f) => {
      try {
        const content = fsSync.readFileSync(nodePath.join(dir, f), 'utf-8');
        return !parseMdxDraft(content);
      } catch {
        return false;
      }
    })
    .map((f) => f.replace('.mdx', ''));
}

function getSitemapPath() {
  const distPath = nodePath.join(APP_DIST, 'sitemap.xml');
  if (fsSync.existsSync(distPath)) return distPath;

  const pubPath = nodePath.join(APP_PUBLIC, 'sitemap.xml');
  if (fsSync.existsSync(pubPath)) return pubPath;

  return null;
}

// ─── plugin ──────────────────────────────────────────────────────────────────

export default {
  name: 'build-check-sitemap',

  description: 'Verifica sitemap.xml: URLs sem post correspondente são reportadas',

  severity: 'warn',

  when: ['post-build'],

  async run(ctx) {
    const { log } = ctx;

    // Localiza sitemap.xml
    const sitemapPath = getSitemapPath();
    if (!sitemapPath) {
      return {
        ok: false,
        message: 'sitemap.xml não encontrado',
        fix_hint: 'Execute: node prismanage/bin/prismanage.mjs build run prerender',
        details: [
          `Procurado em: ${APP_DIST}/sitemap.xml`,
          `Procurado em: ${APP_PUBLIC}/sitemap.xml`,
        ],
      };
    }

    log.info(`Lendo sitemap: ${sitemapPath}`);

    let xml;
    try {
      xml = await readText(sitemapPath);
    } catch (err) {
      return {
        ok: false,
        message: `Erro ao ler sitemap.xml: ${err.message}`,
        fix_hint: 'Verifique permissões e regenere o sitemap',
        details: [],
      };
    }

    // Extrai URLs do sitemap
    const allUrls = extractSitemapUrls(xml);
    log.info(`${allUrls.length} URL(s) no sitemap`);

    // Filtra apenas URLs de blog (ex: https://fimdatrilha.com.br/blog/meu-post)
    const baseUrl = SITE.url;
    const blogPrefix = `${baseUrl}/blog/`;

    const sitemapBlogUrls = allUrls
      .filter((u) => u.startsWith(blogPrefix))
      // Exclui URLs de idiomas alternativos (en/, es/, de/, fr/)
      .filter((u) => {
        const after = u.slice(blogPrefix.length);
        // Se começa com idioma/ (2 letras + /), é alternativo
        return !/^[a-z]{2}\//.test(after);
      });

    const sitemapSlugs = sitemapBlogUrls.map((u) => u.slice(blogPrefix.length).replace(/\/$/, ''));
    log.info(`${sitemapSlugs.length} slug(s) de blog no sitemap (PT)`);

    // Slugs publicados no filesystem
    const publishedSlugs = getPublishedBlogSlugs();
    log.info(`${publishedSlugs.length} post(s) publicado(s) encontrado(s)`);

    const publishedSet = new Set(publishedSlugs);
    const orphanUrls = sitemapSlugs.filter((s) => !publishedSet.has(s));

    if (orphanUrls.length > 0) {
      return {
        ok: false,
        message: `${orphanUrls.length} URL(s) no sitemap sem post correspondente`,
        fix_hint:
          'Regenere o sitemap (prismanage build run prerender) ou adicione/restaure os posts faltantes.',
        details: [
          `Total URLs sitemap: ${allUrls.length}`,
          `URLs blog (PT): ${sitemapSlugs.length}`,
          `Posts publicados: ${publishedSlugs.length}`,
          '',
          'URLs sem post:',
          ...orphanUrls.map((s) => `  ${blogPrefix}${s}`),
          '',
          pickForContext('validacao', { mode: 'short' }),
        ],
      };
    }

    return {
      ok: true,
      message: `Sitemap ok — ${sitemapSlugs.length} URL(s) de blog verificada(s)`,
      fix_hint: null,
      details: [
        `Total URLs: ${allUrls.length}`,
        `URLs blog (PT): ${sitemapSlugs.length}`,
        `Posts publicados: ${publishedSlugs.length}`,
        `Arquivo: ${sitemapPath}`,
      ],
    };
  },
};
