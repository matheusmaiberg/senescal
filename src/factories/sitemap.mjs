/**
 * Sitemap Factory — gera conteúdo XML de sitemap
 *
 * Pura: recebe rotas e configurações, retorna string. Sem I/O.
 */

/**
 * @param {string[]} routes — rotas base (sem prefixo de idioma)
 * @param {Object} opts
 * @param {string} opts.baseUrl
 * @param {string[]} opts.langs — idiomas para hreflang
 * @returns {string} XML do sitemap multilíngue
 */
export function generateSitemap(routes, { baseUrl, langs = [] } = {}) {
  if (!baseUrl) throw new Error('baseUrl é obrigatório');

  const urls = [];

  // URLs base com hreflang
  for (const route of routes) {
    const loc = `${baseUrl}${route}`;
    const depth = route === '/' ? 1 : route.split('/').filter(Boolean).length;
    const priority = route === '/' ? '1.0' : depth > 1 ? '0.7' : '0.8';

    let alternates = `    <xhtml:link rel="alternate" hreflang="pt-BR" href="${loc}" />\n`;
    for (const lang of langs) {
      alternates += `    <xhtml:link rel="alternate" hreflang="${lang}" href="${baseUrl}/${lang}${route}" />\n`;
    }
    alternates += `    <xhtml:link rel="alternate" hreflang="x-default" href="${loc}" />`;

    urls.push(
      `  <url>\n    <loc>${loc}</loc>\n${alternates}\n    <changefreq>monthly</changefreq>\n    <priority>${priority}</priority>\n  </url>`
    );
  }

  // URLs com prefixo de idioma diretamente
  for (const lang of langs) {
    for (const route of routes) {
      const loc = `${baseUrl}/${lang}${route}`;
      const depth = route === '/' ? 1 : route.split('/').filter(Boolean).length;
      const priority = route === '/' ? '1.0' : depth > 1 ? '0.7' : '0.8';
      urls.push(
        `  <url>\n    <loc>${loc}</loc>\n    <changefreq>monthly</changefreq>\n    <priority>${priority}</priority>\n  </url>`
      );
    }
  }

  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml">\n${urls.join('\n')}\n</urlset>`;
}

/**
 * Gera robots.txt de forma simples (sem hreflang)
 * @param {string[]} routes
 * @param {string} baseUrl
 * @returns {string}
 */
export function generateSimpleSitemap(routes, baseUrl) {
  const urls = routes.map((route) => {
    const loc = `${baseUrl}${route}`;
    const depth = route === '/' ? 1 : route.split('/').filter(Boolean).length;
    const priority = route === '/' ? '1.0' : depth > 1 ? '0.7' : '0.8';
    return `  <url>\n    <loc>${loc}</loc>\n    <changefreq>monthly</changefreq>\n    <priority>${priority}</priority>\n  </url>`;
  });

  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls.join('\n')}\n</urlset>`;
}
