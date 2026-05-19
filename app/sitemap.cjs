const fs = require('fs');
const path = require('path');

const DIST_DIR = path.resolve(__dirname, '../../app/dist');
const BASE_URL = 'https://vemprailhadomel.com.br';
const LANGS = ['es', 'en', 'de', 'fr'];

const categoryFiles = {
  praia: 'praias',
  trilha: 'trilhas',
  atracao: 'atracoes',
  passeio: 'passeios',
  pousada: 'pousadas',
  restaurante: 'restaurantes',
  morro: 'morros',
  vila: 'vilas',
  ilha: 'ilhas',
  trapiche: 'trapiches',
};

function loadJson(name) {
  const filePath = path.resolve(__dirname, `../src/data/${name}.json`);
  return JSON.parse(fs.readFileSync(filePath, 'utf-8'));
}

function getBlogSlugs() {
  const blogDir = path.resolve(__dirname, '../src/content/blog/pt');
  if (!fs.existsSync(blogDir)) return [];
  return fs
    .readdirSync(blogDir)
    .filter(f => f.endsWith('.mdx'))
    .map(f => {
      const slug = f.replace(/\.mdx$/, '');
      const content = fs.readFileSync(path.join(blogDir, f), 'utf-8');
      // Extrai status do frontmatter
      const statusMatch = content.match(/status\s*:\s*['"']?(\w+)['"']?/);
      const status = statusMatch ? statusMatch[1] : 'published';
      return { slug, status };
    })
    .filter(item => item.status !== 'draft')
    .map(item => item.slug);
}

function generateBaseRoutes() {
  const routes = ['/', '/guia-completo', '/experiencias', '/o-que-fazer', '/como-chegar', '/blog'];

  for (const [cat, file] of Object.entries(categoryFiles)) {
    routes.push(`/${cat}`);
    const items = loadJson(file);
    for (const item of items) {
      if (item.status === 'published' && item.handle) {
        routes.push(`/${cat}/${item.handle}`);
      }
    }
  }

  // Rotas de blog
  for (const slug of getBlogSlugs()) {
    routes.push(`/blog/${slug}`);
  }

  return [...new Set(routes)];
}

function generateSitemap(routes) {
  const urls = routes
    .map(route => {
      const loc = `${BASE_URL}${route}`;
      const priority =
        route === '/' ? '1.0' : route.includes('/') && route.split('/').length > 2 ? '0.7' : '0.8';
      return `  <url>\n    <loc>${loc}</loc>\n    <changefreq>monthly</changefreq>\n    <priority>${priority}</priority>\n  </url>`;
    })
    .join('\n');

  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls}\n</urlset>`;
}

function generateMultilingualSitemap(baseRoutes) {
  const urls = baseRoutes
    .map(route => {
      const loc = `${BASE_URL}${route}`;
      const priority =
        route === '/' ? '1.0' : route.includes('/') && route.split('/').length > 2 ? '0.7' : '0.8';

      // hreflang alternates
      let alternates = `    <xhtml:link rel="alternate" hreflang="pt-BR" href="${loc}" />\n`;
      for (const lang of LANGS) {
        const altLoc = `${BASE_URL}/${lang}${route}`;
        alternates += `    <xhtml:link rel="alternate" hreflang="${lang}" href="${altLoc}" />\n`;
      }
      // x-default aponta para pt-BR
      alternates += `    <xhtml:link rel="alternate" hreflang="x-default" href="${loc}" />`;

      return `  <url>\n    <loc>${loc}</loc>\n${alternates}\n    <changefreq>monthly</changefreq>\n    <priority>${priority}</priority>\n  </url>`;
    })
    .join('\n');

  // Adicionar também as URLs com prefixo de idioma diretamente no sitemap
  const langUrls = [];
  for (const lang of LANGS) {
    for (const route of baseRoutes) {
      const loc = `${BASE_URL}/${lang}${route}`;
      const priority =
        route === '/' ? '1.0' : route.includes('/') && route.split('/').length > 2 ? '0.7' : '0.8';
      langUrls.push(
        `  <url>\n    <loc>${loc}</loc>\n    <changefreq>monthly</changefreq>\n    <priority>${priority}</priority>\n  </url>`
      );
    }
  }

  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml">\n${urls}\n${langUrls.join('\n')}\n</urlset>`;
}

function generateRobots() {
  return `User-agent: *\nAllow: /\n\n# Bloqueia rotas de rascunho ou internas\nDisallow: /*?*\n\n# Bing e motores que usam seu índice (DuckDuckGo, Yahoo, Ecosia)\nUser-agent: Bingbot\nCrawl-delay: 1\nAllow: /\n\nUser-agent: DuckDuckBot\nAllow: /\n\nUser-agent: Slurp\nAllow: /\n\n# Brave Search (índice independente)\nUser-agent: BraveBot\nAllow: /\n\nSitemap: ${BASE_URL}/sitemap.xml\n`;
}

function main() {
  const baseRoutes = generateBaseRoutes();
  const sitemap = generateMultilingualSitemap(baseRoutes);
  const robots = generateRobots();

  fs.writeFileSync(path.join(DIST_DIR, 'sitemap.xml'), sitemap, 'utf-8');
  fs.writeFileSync(path.join(DIST_DIR, 'robots.txt'), robots, 'utf-8');

  const totalUrls = baseRoutes.length + baseRoutes.length * LANGS.length;
  console.log(`✅ Sitemap gerado: ${totalUrls} URLs (multilíngue)`);
  console.log(`✅ robots.txt gerado`);
}

main();
