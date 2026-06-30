/**
 * build make rss — Gera dist/feed.xml (RSS do blog).
 *
 * Self-contained: lê os posts de app/src/content/blog/pt e usa domínio/branding
 * do config (SITE.url / SITE.name) — sem hardcode de domínio. Substitui o antigo
 * scripts/app/rss-feed.cjs (vemprailhadomel).
 */

import { readFileSync, readdirSync, existsSync, mkdirSync, writeFileSync } from 'node:fs';
import nodePath from 'node:path';
import { SITE } from '../../config/index.mjs';

function escapeXml(str) {
  return String(str)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&apos;');
}

function loadPosts(blogDir) {
  if (!existsSync(blogDir)) return [];
  const posts = [];
  for (const file of readdirSync(blogDir).filter((f) => f.endsWith('.mdx'))) {
    const content = readFileSync(nodePath.join(blogDir, file), 'utf-8');
    const fmMatch = content.match(/export\s+const\s+frontmatter\s*=\s*\{([\s\S]*?)\};/);
    if (!fmMatch) continue;
    try {
      const fm = new Function(`return ({${fmMatch[1]}})`)();
      if (fm.status === 'draft') continue;
      const slug = file.replace(/\.mdx$/, '');
      posts.push({
        slug,
        title: fm.title || slug,
        excerpt: fm.excerpt || '',
        publishedAt: fm.publishedAt || new Date().toISOString().split('T')[0],
        author: fm.author || SITE.name,
        tags: fm.tags || [],
        coverImage: fm.coverImage || '',
      });
    } catch { /* frontmatter malformado — ignora */ }
  }
  return posts.sort((a, b) => new Date(b.publishedAt) - new Date(a.publishedAt));
}

function generateRSS(posts, { baseUrl, siteName }) {
  const now = new Date().toUTCString();
  const items = posts.map((post) => {
    const url = `${baseUrl}/blog/${post.slug}`;
    const pubDate = new Date(post.publishedAt).toUTCString();
    const image = post.coverImage ? `<enclosure url="${baseUrl}${post.coverImage}" type="image/jpeg" />` : '';
    const categories = post.tags.map((t) => `<category>${escapeXml(t)}</category>`).join('\n      ');
    return `    <item>
      <title>${escapeXml(post.title)}</title>
      <link>${url}</link>
      <guid isPermaLink="true">${url}</guid>
      <pubDate>${pubDate}</pubDate>
      <description>${escapeXml(post.excerpt)}</description>
      <author>${escapeXml(post.author)}</author>
      ${categories}
      ${image}
    </item>`;
  }).join('\n');

  return `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom">
  <channel>
    <title>${escapeXml(siteName)} — Blog</title>
    <link>${baseUrl}/blog</link>
    <description>Blog da ${escapeXml(siteName)} — Ilha do Mel, litoral do Paraná.</description>
    <language>pt-BR</language>
    <lastBuildDate>${now}</lastBuildDate>
    <atom:link href="${baseUrl}/feed.xml" rel="self" type="application/rss+xml" />
${items}
  </channel>
</rss>`;
}

export default {
  name: 'build-make-rss',
  description: 'Gera dist/feed.xml (RSS do blog) com domínio/branding do config',
  when: ['post-build', 'manual'],
  supports_dry_run: true,

  async run(ctx) {
    const { log, paths, args } = ctx;
    const blogDir = nodePath.join(paths.app, 'src', 'content', 'blog', 'pt');
    const distDir = nodePath.join(paths.app, 'dist');

    const posts = loadPosts(blogDir);
    if (posts.length === 0) {
      return { ok: true, result: 'skipped', message: 'Nenhum post publicado — feed não gerado' };
    }
    if (args.dryRun) {
      return { ok: true, dry_run: true, result: 'created', message: `[dry-run] geraria feed com ${posts.length} post(s) (${SITE.url})` };
    }

    if (!existsSync(distDir)) mkdirSync(distDir, { recursive: true });
    writeFileSync(nodePath.join(distDir, 'feed.xml'), generateRSS(posts, { baseUrl: SITE.url, siteName: SITE.name }), 'utf-8');

    return { ok: true, result: 'created', message: `Feed RSS gerado: ${posts.length} post(s) em dist/feed.xml (${SITE.url})` };
  },
};
