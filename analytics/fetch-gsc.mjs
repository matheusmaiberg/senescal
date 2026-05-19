#!/usr/bin/env node
/**
 * Fetch GSC — Google Search Console API
 *
 * Coleta dados de performance, URLs, sitemap e erros.
 *
 * Uso:
 *   node scripts/analytics/fetch-gsc.mjs
 *   ANALYTICS_GSC_SITE_URL=https://vemprailhadomel.com.br/ node scripts/analytics/fetch-gsc.mjs
 *   ANALYTICS_START_DATE=2026-04-01 ANALYTICS_END_DATE=2026-04-30 node scripts/analytics/fetch-gsc.mjs
 */
import { writeFileSync, existsSync, mkdirSync } from 'fs';
import { resolve } from 'path';
import { google } from 'googleapis';
import {
  GSC_SITE_URL,
  getServiceAccount,
  DEFAULT_START_DATE,
  DEFAULT_END_DATE,
  OUTPUT_DIR,
} from './config.mjs';

const startDate = process.argv[2] ?? DEFAULT_START_DATE;
const endDate = process.argv[3] ?? DEFAULT_END_DATE;

console.log(`🔍 GSC — Site: ${GSC_SITE_URL}`);
console.log(`📅 Período: ${startDate} → ${endDate}`);

// ─── Auth ───
const auth = new google.auth.GoogleAuth({
  credentials: getServiceAccount(),
  scopes: ['https://www.googleapis.com/auth/webmasters.readonly'],
});

const searchconsole = google.searchconsole({ version: 'v1', auth });
const webmasters = google.webmasters({ version: 'v3', auth });

const reports = [];

// ─── 1. Performance por consulta ───
console.log('\n🔍 Performance por consulta...');
const queryRes = await searchconsole.searchanalytics.query({
  siteUrl: GSC_SITE_URL,
  requestBody: {
    startDate,
    endDate,
    dimensions: ['query'],
    rowLimit: 25000,
  },
});
reports.push({
  name: 'performance-por-consulta',
  rows: queryRes.data.rows || [],
});
console.log(`   ✅ ${(queryRes.data.rows || []).length} consultas`);

// ─── 2. Performance por página ───
console.log('\n🔍 Performance por página...');
const pageRes = await searchconsole.searchanalytics.query({
  siteUrl: GSC_SITE_URL,
  requestBody: {
    startDate,
    endDate,
    dimensions: ['page'],
    rowLimit: 25000,
  },
});
reports.push({
  name: 'performance-por-pagina',
  rows: pageRes.data.rows || [],
});
console.log(`   ✅ ${(pageRes.data.rows || []).length} páginas`);

// ─── 3. Performance por país ───
console.log('\n🔍 Performance por país...');
const countryRes = await searchconsole.searchanalytics.query({
  siteUrl: GSC_SITE_URL,
  requestBody: {
    startDate,
    endDate,
    dimensions: ['country'],
    rowLimit: 25000,
  },
});
reports.push({
  name: 'performance-por-pais',
  rows: countryRes.data.rows || [],
});
console.log(`   ✅ ${(countryRes.data.rows || []).length} países`);

// ─── 4. Performance por dispositivo ───
console.log('\n🔍 Performance por dispositivo...');
const deviceRes = await searchconsole.searchanalytics.query({
  siteUrl: GSC_SITE_URL,
  requestBody: {
    startDate,
    endDate,
    dimensions: ['device'],
    rowLimit: 25000,
  },
});
reports.push({
  name: 'performance-por-dispositivo',
  rows: deviceRes.data.rows || [],
});
console.log(`   ✅ ${(deviceRes.data.rows || []).length} dispositivos`);

// ─── 5. Performance por data ───
console.log('\n🔍 Performance por data...');
const dateRes = await searchconsole.searchanalytics.query({
  siteUrl: GSC_SITE_URL,
  requestBody: {
    startDate,
    endDate,
    dimensions: ['date'],
    rowLimit: 25000,
  },
});
reports.push({
  name: 'performance-por-data',
  rows: dateRes.data.rows || [],
});
console.log(`   ✅ ${(dateRes.data.rows || []).length} dias`);

// ─── 6. URLs indexadas / não indexadas ───
console.log('\n🔍 Status de indexação...');
try {
  const inspectRes = await webmasters.urlTestingTools.batchRun({
    siteUrl: GSC_SITE_URL,
    requestBody: {}, // requer lista de URLs; deixamos como placeholder
  });
  reports.push({
    name: 'indexacao',
    note: 'Use a API de Inspection URL por URL individual.',
    rows: [],
  });
} catch {
  reports.push({
    name: 'indexacao',
    note: 'API de Inspection requer URLs individuais. Use o GSC manualmente ou a API por URL.',
    rows: [],
  });
}

// ─── 7. Sitemaps ───
console.log('\n🔍 Sitemaps...');
try {
  const sitemapsRes = await webmasters.sitemaps.list({ siteUrl: GSC_SITE_URL });
  reports.push({
    name: 'sitemaps',
    rows: sitemapsRes.data.sitemap || [],
  });
  console.log(`   ✅ ${(sitemapsRes.data.sitemap || []).length} sitemaps`);
} catch (err) {
  reports.push({
    name: 'sitemaps',
    error: err.message,
    rows: [],
  });
  console.log('   ⚠️ Não foi possível listar sitemaps');
}

// ─── Salvar ───
if (!existsSync(OUTPUT_DIR)) {
  mkdirSync(OUTPUT_DIR, { recursive: true });
}

const outFile = resolve(OUTPUT_DIR, `gsc-${startDate}_${endDate}.json`);
writeFileSync(outFile, JSON.stringify({
  siteUrl: GSC_SITE_URL,
  fetchedAt: new Date().toISOString(),
  period: { startDate, endDate },
  reports,
}, null, 2));

console.log(`\n💾 Dados salvos em: ${outFile}`);
console.log(`   Relatórios: ${reports.map(r => r.name).join(', ')}`);
