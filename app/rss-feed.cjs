const fs = require('fs');
const path = require('path');

const BASE_URL = 'https://vemprailhadomel.com.br';
const BLOG_DIR = path.resolve(__dirname, '../../app/src/content/blog/pt');
const DIST_DIR = path.resolve(__dirname, '../../app/dist');

function loadPosts() {
  if (!fs.existsSync(BLOG_DIR)) return [];

  const files = fs.readdirSync(BLOG_DIR).filter(f => f.endsWith('.mdx'));
  const posts = [];

  for (const file of files) {
    const content = fs.readFileSync(path.join(BLOG_DIR, file), 'utf-8');

    // Extrai frontmatter do export const frontmatter = { ... }
    const fmMatch = content.match(/export\s+const\s+frontmatter\s*=\s*\{([\s\S]*?)\};/);
    if (!fmMatch) continue;

    try {
      // Avalia o objeto de forma segura usando Function
      const fn = new Function(`return ({${fmMatch[1]}})`);
      const fm = fn();

      if (fm.status === 'draft') continue;

      const slug = file.replace(/\.mdx$/, '');
      posts.push({
        slug,
        title: fm.title || slug,
        excerpt: fm.excerpt || '',
        publishedAt: fm.publishedAt || new Date().toISOString().split('T')[0],
        author: fm.author || 'Guia Ilha do Mel',
        tags: fm.tags || [],
        coverImage: fm.coverImage || '',
        readingTime: fm.readingTime || '',
      });
    } catch {
      // ignora posts com frontmatter malformado
    }
  }

  // Ordena por data (mais recente primeiro)
  return posts.sort((a, b) => new Date(b.publishedAt) - new Date(a.publishedAt));
}

function escapeXml(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function generateRSS(posts) {
  const now = new Date().toUTCString();
  const items = posts
    .map(post => {
      const url = `${BASE_URL}/blog/${post.slug}`;
      const pubDate = new Date(post.publishedAt).toUTCString();
      const image = post.coverImage ? `<enclosure url="${BASE_URL}${post.coverImage}" type="image/jpeg" />` : '';
      const categories = post.tags.map(tag => `<category>${escapeXml(tag)}</category>`).join('\n      ');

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
    })
    .join('\n');

  return `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom">
  <channel>
    <title>Guia Ilha do Mel — Blog</title>
    <link>${BASE_URL}/blog</link>
    <description>Dicas, roteiros e guias completos para visitar a Ilha do Mel, no litoral do Paraná.</description>
    <language>pt-BR</language>
    <lastBuildDate>${now}</lastBuildDate>
    <atom:link href="${BASE_URL}/feed.xml" rel="self" type="application/rss+xml" />
    <image>
      <url>${BASE_URL}/images/hero-bg.jpg</url>
      <title>Guia Ilha do Mel</title>
      <link>${BASE_URL}</link>
    </image>
${items}
  </channel>
</rss>`;
}

function main() {
  const posts = loadPosts();
  if (posts.length === 0) {
    console.log('⚠️ Nenhum post encontrado para gerar o feed RSS.');
    return;
  }

  const rss = generateRSS(posts);

  // Garante que o diretório dist existe
  if (!fs.existsSync(DIST_DIR)) {
    fs.mkdirSync(DIST_DIR, { recursive: true });
  }

  fs.writeFileSync(path.join(DIST_DIR, 'feed.xml'), rss, 'utf-8');
  console.log(`✅ Feed RSS gerado: ${posts.length} posts`);
  console.log(`📄 Salvo em: app/dist/feed.xml`);
}

main();
