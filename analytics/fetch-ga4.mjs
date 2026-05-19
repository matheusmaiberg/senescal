#!/usr/bin/env node
/**
 * Fetch GA4 — Google Analytics Data API v1
 *
 * Coleta métricas e dimensões do GA4 e salva em JSON local.
 *
 * Uso:
 *   node scripts/analytics/fetch-ga4.mjs
 *   ANALYTICS_GA4_PROPERTY_ID=123456789 node scripts/analytics/fetch-ga4.mjs
 *   ANALYTICS_START_DATE=2026-04-01 ANALYTICS_END_DATE=2026-04-30 node scripts/analytics/fetch-ga4.mjs
 */
import { writeFileSync, existsSync, mkdirSync } from 'fs';
import { resolve } from 'path';
import { google } from 'googleapis';
import {
  GA4_PROPERTY_ID,
  GSC_SITE_URL,
  getServiceAccount,
  DEFAULT_START_DATE,
  DEFAULT_END_DATE,
  OUTPUT_DIR,
} from './config.mjs';

// ─── Validação ───
if (!GA4_PROPERTY_ID) {
  console.error('❌ Defina ANALYTICS_GA4_PROPERTY_ID (ex: 123456789)');
  process.exit(1);
}

const startDate = process.argv[2] ?? DEFAULT_START_DATE;
const endDate = process.argv[3] ?? DEFAULT_END_DATE;

console.log(`📊 GA4 — Property: ${GA4_PROPERTY_ID}`);
console.log(`📅 Período: ${startDate} → ${endDate}`);

// ─── Auth ───
const auth = new google.auth.GoogleAuth({
  credentials: getServiceAccount(),
  scopes: ['https://www.googleapis.com/auth/analytics.readonly'],
});

const analyticsData = google.analyticsdata({ version: 'v1beta', auth });

// ─── Relatórios ───
const reports = [];

async function runReport(name, dimensions, metrics, limit = 250000) {
  console.log(`\n🔍 ${name}...`);
  const res = await analyticsData.properties.runReport({
    property: `properties/${GA4_PROPERTY_ID}`,
    requestBody: {
      dateRanges: [{ startDate, endDate }],
      dimensions: dimensions.map(d => ({ name: d })),
      metrics: metrics.map(m => ({ name: m })),
      limit,
    },
  });

  const rows = (res.data.rows || []).map(r => {
    const obj = {};
    dimensions.forEach((d, i) => { obj[d] = r.dimensionValues[i].value; });
    metrics.forEach((m, i) => { obj[m] = r.metricValues[i].value; });
    return obj;
  });

  reports.push({
    name,
    dateRange: { startDate, endDate },
    totalRows: res.data.rowCount ?? rows.length,
    rows,
  });

  console.log(`   ✅ ${rows.length} linhas`);
}

// 1. Visão geral por dia
await runReport(
  'visao-geral-diaria',
  ['date'],
  ['sessions', 'activeUsers', 'newUsers', 'screenPageViews', 'averageSessionDuration', 'bounceRate', 'engagementRate']
);

// 2. Páginas mais visitadas
await runReport(
  'paginas-populares',
  ['pagePath', 'pageTitle'],
  ['screenPageViews', 'sessions', 'activeUsers', 'averageEngagementTime', 'bounceRate']
);

// 3. Fontes de tráfego
await runReport(
  'fontes-trafego',
  ['sessionDefaultChannelGrouping', 'sessionSource', 'sessionMedium'],
  ['sessions', 'activeUsers', 'newUsers', 'screenPageViews', 'averageSessionDuration']
);

// 4. Dispositivos
await runReport(
  'dispositivos',
  ['deviceCategory', 'mobileDeviceBranding', 'operatingSystem'],
  ['sessions', 'activeUsers', 'screenPageViews', 'averageSessionDuration']
);

// 5. Eventos customizados (WhatsApp, affiliate, etc.)
await runReport(
  'eventos',
  ['eventName'],
  ['eventCount', 'eventCountPerUser', 'totalUsers']
);

// 6. Eventos com parâmetros (ex: whatsapp_click por provider)
await runReport(
  'eventos-por-provider',
  ['eventName', 'customEvent:provider'],
  ['eventCount', 'totalUsers']
);

// 7. Países / Cidades
await runReport(
  'geolocalizacao',
  ['country', 'region', 'city'],
  ['sessions', 'activeUsers', 'newUsers', 'screenPageViews']
);

// 8. Conversões (se houver)
await runReport(
  'conversoes',
  ['eventName'],
  ['eventCount', 'totalUsers', 'eventValue']
);

// ─── Salvar ───
if (!existsSync(OUTPUT_DIR)) {
  mkdirSync(OUTPUT_DIR, { recursive: true });
}

const outFile = resolve(OUTPUT_DIR, `ga4-${startDate}_${endDate}.json`);
writeFileSync(outFile, JSON.stringify({
  propertyId: GA4_PROPERTY_ID,
  siteUrl: GSC_SITE_URL,
  fetchedAt: new Date().toISOString(),
  period: { startDate, endDate },
  reports,
}, null, 2));

console.log(`\n💾 Dados salvos em: ${outFile}`);
console.log(`   Relatórios: ${reports.map(r => r.name).join(', ')}`);
