import { chromium } from 'playwright';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import http from 'http';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DIST_DIR = path.resolve(__dirname, '../../app/dist');
const PORT = 3456;

// Simples servidor estático
function startServer() {
  return new Promise(resolve => {
    const server = http.createServer((req, res) => {
      const filePath = path.join(DIST_DIR, req.url === '/' ? 'index.html' : req.url);
      const ext = path.extname(filePath);
      const contentType =
        {
          '.html': 'text/html',
          '.js': 'application/javascript',
          '.css': 'text/css',
          '.json': 'application/json',
          '.png': 'image/png',
          '.jpg': 'image/jpeg',
          '.jpeg': 'image/jpeg',
          '.svg': 'image/svg+xml',
          '.ico': 'image/x-icon',
        }[ext] || 'application/octet-stream';

      fs.readFile(filePath, (err, data) => {
        if (err) {
          // SPA fallback: serve index.html para rotas desconhecidas
          fs.readFile(path.join(DIST_DIR, 'index.html'), (err2, data2) => {
            if (err2) {
              res.writeHead(404);
              res.end('Not found');
            } else {
              res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
              res.end(data2);
            }
          });
        } else {
          const ct = contentType === 'text/html' ? 'text/html; charset=utf-8' : contentType;
          res.writeHead(200, { 'Content-Type': ct });
          res.end(data);
        }
      });
    });
    server.listen(PORT, () => {
      console.log(`Servidor local: http://localhost:${PORT}`);
      resolve(server);
    });
  });
}

function loadJson(name) {
  const filePath = path.resolve(__dirname, `../../app/src/data/${name}.json`);
  return JSON.parse(fs.readFileSync(filePath, 'utf-8'));
}

function getBlogSlugs() {
  const blogDir = path.resolve(__dirname, '../../app/src/content/blog');
  if (!fs.existsSync(blogDir)) return [];
  return fs
    .readdirSync(blogDir)
    .filter(f => f.endsWith('.mdx'))
    .map(f => f.replace(/\.mdx$/, ''));
}

function generateRoutes() {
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
  const baseRoutes = ['/', '/guia-completo', '/experiencias', '/o-que-fazer', '/como-chegar', '/blog'];
  const routes = [...baseRoutes];

  // Rotas de categoria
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
  const blogSlugs = getBlogSlugs();
  for (const slug of blogSlugs) {
    routes.push(`/blog/${slug}`);
  }

  // Rotas multilíngue (ES, EN, DE, FR)
  const langs = ['es', 'en', 'de', 'fr'];
  for (const lang of langs) {
    for (const r of baseRoutes) {
      routes.push(`/${lang}${r}`);
    }
    for (const [cat, file] of Object.entries(categoryFiles)) {
      routes.push(`/${lang}/${cat}`);
      const items = loadJson(file);
      for (const item of items) {
        if (item.status === 'published' && item.handle) {
          routes.push(`/${lang}/${cat}/${item.handle}`);
        }
      }
    }
    for (const slug of blogSlugs) {
      routes.push(`/${lang}/blog/${slug}`);
    }
  }

  // Remover duplicatas
  return [...new Set(routes)];
}

async function renderRoute(page, route) {
  const url = `http://localhost:${PORT}${route}`;
  try {
    await page.goto(url, { waitUntil: 'networkidle', timeout: 60000 });
    // Aguarda conteúdo real renderizar (h1 ou marcador data-seo-ready)
    await page.waitForSelector('h1, [data-seo-ready]', { timeout: 5000 }).catch(() => {
      // Fallback: se não encontrar h1 em 5s, continua mesmo assim
      console.warn(`   ⚠️  ${route}: h1 não encontrado no prerender`);
    });
    const html = await page.content();
    const fixedHtml = html.replace(/href="\.\//g, 'href="/').replace(/src="\.\//g, 'src="/');
    const outputPath = route === '/' ? path.join(DIST_DIR, 'index.html') : path.join(DIST_DIR, route, 'index.html');
    fs.mkdirSync(path.dirname(outputPath), { recursive: true });
    fs.writeFileSync(outputPath, fixedHtml, 'utf-8');
    console.log(`✅ ${route}`);
  } catch (err) {
    console.error(`❌ Erro em ${route}:`, err.message);
  }
}

async function prerender() {
  const server = await startServer();
  const routes = generateRoutes();

  const browser = await chromium.launch();
  const context = await browser.newContext();

  // Processa em batches de 8 páginas em paralelo
  const BATCH_SIZE = 8;
  for (let i = 0; i < routes.length; i += BATCH_SIZE) {
    const batch = routes.slice(i, i + BATCH_SIZE);
    const pages = await Promise.all(batch.map(() => context.newPage()));
    await Promise.all(batch.map((route, idx) => renderRoute(pages[idx], route)));
    await Promise.all(pages.map(p => p.close()));
  }

  await browser.close();
  server.close();
  console.log(`\nPrerender completo: ${routes.length} rotas`);
}

prerender().catch(err => {
  console.error(err);
  process.exit(1);
});
