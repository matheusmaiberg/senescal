#!/usr/bin/env node
/**
 * Gera screenshots de todas as paginas do site.
 *
 * Executa no contexto de app/ (onde playwright esta instalado).
 */

const fs = require('fs');
const path = require('path');
const { chromium } = require('playwright');

const APP_DIR = path.resolve(__dirname, '../../app');
const OUTPUT_DIR = path.join(APP_DIR, 'docs/frontend');
const NAV_TIMEOUT = 15000;

/* ================================================================
 * CONFIG VIA ARGUMENTOS
 * ================================================================ */

const args = process.argv.slice(2);
const baseUrlFlag = args.find(a => a.startsWith('--url='));
const baseUrl = baseUrlFlag ? baseUrlFlag.split('=')[1] : 'https://vemprailhadomel.com.br';

/* ================================================================
 * ROTAS
 * ================================================================ */

const STATIC_ROUTES = ['/', '/guia-completo', '/experiencias', '/o-que-fazer'];
const CATEGORIES = ['praias', 'trilhas', 'atracoes', 'passeios', 'pousadas', 'restaurantes'];

function getAllRoutes() {
  const routes = [...STATIC_ROUTES];

  // Rotas de categoria
  for (const cat of CATEGORIES) {
    routes.push(`/${cat}`);
  }

  // Rotas de entidade (apenas published)
  const dataDir = path.join(APP_DIR, 'src/data');
  for (const cat of CATEGORIES) {
    const jsonPath = path.join(dataDir, `${cat}.json`);
    if (!fs.existsSync(jsonPath)) continue;
    try {
      const data = JSON.parse(fs.readFileSync(jsonPath, 'utf-8'));
      const items = Array.isArray(data) ? data : data.items || [];
      for (const item of items) {
        if (item.status === 'published' && item.handle) {
          routes.push(`/${cat}/${item.handle}`);
        }
      }
    } catch (err) {
      console.error(`[WARN] Falha ao ler ${jsonPath}:`, err.message);
    }
  }

  return routes;
}

/* ================================================================
 * SCREENSHOTS
 * ================================================================ */

async function takeScreenshots(browser, route) {
  const safeName = route.replace(/^\//, '').replace(/\//g, '_') || 'index';
  const dir = path.join(OUTPUT_DIR, safeName);
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }

  const url = `${baseUrl}/#${route}`;

  // Desktop
  const ctxDesktop = await browser.newContext({
    viewport: { width: 1920, height: 1080 },
  });
  const pageDesktop = await ctxDesktop.newPage();
  await pageDesktop.goto(url, { waitUntil: 'networkidle', timeout: NAV_TIMEOUT });
  await pageDesktop.screenshot({ path: path.join(dir, 'desktop.png'), fullPage: true });
  await ctxDesktop.close();

  // Mobile
  const ctxMobile = await browser.newContext({
    viewport: { width: 375, height: 667 },
    userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 16_0 like Mac OS X)',
  });
  const pageMobile = await ctxMobile.newPage();
  await pageMobile.goto(url, { waitUntil: 'networkidle', timeout: NAV_TIMEOUT });
  await pageMobile.screenshot({ path: path.join(dir, 'mobile.png'), fullPage: true });
  await ctxMobile.close();

  console.log(`✓ ${route}`);
}

/* ================================================================
 * MAIN
 * ================================================================ */

async function main() {
  console.log(`URL base: ${baseUrl}`);

  const routes = getAllRoutes();
  console.log(`${routes.length} rotas encontradas`);

  const browser = await chromium.launch({ headless: true });

  try {
    // Processa em batches de 5 para paralelizar sem sobrecarregar
    const BATCH_SIZE = 5;
    for (let i = 0; i < routes.length; i += BATCH_SIZE) {
      const batch = routes.slice(i, i + BATCH_SIZE);
      console.log(
        `\nBatch ${Math.floor(i / BATCH_SIZE) + 1}/${Math.ceil(routes.length / BATCH_SIZE)}: ${batch.join(', ')}`
      );
      await Promise.all(
        batch.map(async route => {
          try {
            await takeScreenshots(browser, route);
          } catch (err) {
            console.error(`✗ ${route}: ${err.message}`);
          }
        })
      );
    }
  } finally {
    await browser.close();
  }

  console.log(`\nScreenshots salvos em: ${OUTPUT_DIR}`);
}

main().catch(err => {
  console.error(err);
  process.exit(1);
});
