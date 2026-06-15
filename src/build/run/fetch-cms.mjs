/**
 * build run fetch-cms — Busca dados do Payload CMS e gera JSONs estáticos
 *
 * Comando: prismanage build run fetch-cms
 *          prismanage build run fetch-cms --dry-run   (lista o que seria gerado)
 *
 * Env vars:
 *   CMS_URL  — URL base do Payload (default: https://admin.vemprailhadomel.com.br)
 *
 * severity: 'error'
 * when: ['ci', 'manual']
 */

import fs from 'node:fs/promises';
import nodePath from 'node:path';

const PLURAL_MAP = {
  praia: 'praias', trilha: 'trilhas', atracao: 'atracoes',
  passeio: 'passeios', pousada: 'pousadas', restaurante: 'restaurantes',
  morro: 'morros', vila: 'vilas', ilha: 'ilhas', trapiche: 'trapiches',
};

// ── helpers Lexical ──────────────────────────────────────────────────────────

function extractText(node) {
  if (!node) return '';
  if (typeof node === 'string') return node;
  if (node.text) return node.text;
  if (node.children) return node.children.map(extractText).join('');
  return '';
}

function lexicalToText(doc) {
  return doc?.root ? extractText(doc.root).trim() : '';
}

function tryParseJSON(v) {
  if (typeof v !== 'string') return v;
  try { return JSON.parse(v); } catch { return v; }
}

// ── normalização ─────────────────────────────────────────────────────────────

function normalizeSEO(seo) {
  if (!seo) return {};
  const r = {};
  if (seo.metaTitle)       r.metaTitle       = seo.metaTitle;
  if (seo.metaDescription) r.metaDescription = seo.metaDescription;
  if (seo.keywords) {
    const p = tryParseJSON(seo.keywords);
    r.keywords = Array.isArray(p) ? p : seo.keywords;
  }
  if (seo.canonical) r.canonical = seo.canonical;
  if (seo.ogImage)   r.ogImage   = seo.ogImage;
  return r;
}

function toLegacy(entity, imageFallback) {
  const img     = entity.image?.url || entity.image?.filename || '';
  const gallery = (entity.gallery || [])
    .map(g => g.image?.url || g.image?.filename || '').filter(Boolean);

  const result = {
    id:                entity.id,
    handle:            entity.handle,
    title:             entity.title,
    subtitle:          entity.subtitle,
    category:          entity.category,
    status:            entity.status || 'published',
    vilarejo:          entity.vilarejo,
    vilarejoName:      entity.vilarejoName,
    description:       lexicalToText(entity.description),
    highlights:        (entity.highlights || []).map(h => h.item),
    tips:              (entity.tips || []).map(t => t.item),
    nearbyAttractions: (entity.nearbyAttractions || []).map(r =>
      typeof r === 'string' ? r : r.handle || r.id),
    image:   img || imageFallback?.image || '',
    gallery: gallery.length ? gallery : (imageFallback?.gallery || []),
    seo:     normalizeSEO(entity.seo),
    schemaOrg: tryParseJSON(entity.schemaOrg) || entity.schemaOrg || {},
  };

  if (entity.googlePlaceId)    result.googlePlaceId = entity.googlePlaceId;
  if (entity.geo?.latitude != null) result.geo = entity.geo;
  if (entity.specifics && typeof entity.specifics === 'object') {
    for (const [k, v] of Object.entries(entity.specifics)) {
      if (v !== undefined && v !== null) result[k] = v;
    }
  }

  return result;
}

// ── fetch ────────────────────────────────────────────────────────────────────

async function fetchCollection(cmsUrl, collection) {
  const url = new URL(`/api/${collection}`, cmsUrl);
  url.searchParams.set('limit', '1000');
  url.searchParams.set('depth', '1');
  const res = await fetch(url.toString());
  if (!res.ok) throw new Error(`Falha ao buscar ${collection}: ${res.status} ${res.statusText}`);
  const data = await res.json();
  return data.docs || [];
}

// ── plugin ───────────────────────────────────────────────────────────────────

export default {
  description: 'Busca entidades do Payload CMS e gera JSONs estáticos em app/src/data/generated/',
  severity: 'error',
  when: ['ci', 'manual'],

  async run(ctx) {
    const { log, paths, args } = ctx;
    const dryRun = args.dryRun;
    const cmsUrl = process.env.CMS_URL || 'https://admin.vemprailhadomel.com.br';
    const outputDir = nodePath.join(paths.data, 'generated');
    const dataDir   = paths.data;

    log.info(`Buscando dados do CMS: ${cmsUrl}`);

    // Fallback de imagens originais
    const originalImages = {};
    try {
      const files = (await fs.readdir(dataDir)).filter(f => f.endsWith('.json'));
      for (const file of files) {
        const entities = JSON.parse(await fs.readFile(nodePath.join(dataDir, file), 'utf-8'));
        for (const e of entities) {
          if (e.handle) originalImages[e.handle] = { image: e.image || '', gallery: e.gallery || [] };
        }
      }
      log.info(`${Object.keys(originalImages).length} imagens originais carregadas (fallback)`);
    } catch {
      log.warn('Nao foi possivel carregar imagens originais');
    }

    // Fetch
    let entities;
    try {
      entities = await fetchCollection(cmsUrl, 'entities');
    } catch (err) {
      return { ok: false, message: `Falha ao conectar ao CMS: ${err.message}`, fix_hint: 'Verifique CMS_URL e conectividade' };
    }

    log.info(`${entities.length} entities encontradas`);

    // Agrupa por categoria
    const byCategory = {};
    for (const entity of entities) {
      const legacy = toLegacy(entity, originalImages[entity.handle]);
      (byCategory[legacy.category] = byCategory[legacy.category] || []).push(legacy);
    }

    const details = [];

    if (!dryRun) {
      await fs.mkdir(outputDir, { recursive: true });

      for (const [category, docs] of Object.entries(byCategory)) {
        const filename = PLURAL_MAP[category] || `${category}s`;
        await fs.writeFile(
          nodePath.join(outputDir, `${filename}.json`),
          JSON.stringify(docs, null, 2)
        );
        details.push(`${filename}.json — ${docs.length} items`);
      }

      // Índice
      const index = Object.entries(byCategory).map(([cat, docs]) => ({
        category: cat, count: docs.length, filename: `${PLURAL_MAP[cat] || cat + 's'}.json`,
      }));
      await fs.writeFile(nodePath.join(outputDir, '_index.json'), JSON.stringify(index, null, 2));
      details.push(`_index.json — ${index.length} categorias`);
    } else {
      for (const [category, docs] of Object.entries(byCategory)) {
        details.push(`(dry-run) ${PLURAL_MAP[category] || category + 's'}.json — ${docs.length} items`);
      }
    }

    return {
      ok: true,
      message: `${entities.length} entidade(s) de ${Object.keys(byCategory).length} categoria(s)${dryRun ? ' (dry-run)' : ''}`,
      details,
    };
  },
};
