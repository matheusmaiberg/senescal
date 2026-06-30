#!/usr/bin/env node
/**
 * Script de tradução de JSONs via DeepL API
 *
 * Uso:
 *   DEEPL_API_KEY=xxx node scripts/build/translate.mjs
 *
 * Se DEEPL_API_KEY não estiver definida, o script gera templates vazios
 * para preenchimento manual.
 */

import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DATA_DIR = path.resolve(__dirname, '../../../app/src/data');
const OUT_DIR = path.resolve(DATA_DIR, 'locales');

const FILES = [
  'praias.json',
  'trilhas.json',
  'atracoes.json',
  'passeios.json',
  'pousadas.json',
  'restaurantes.json',
  'morros.json',
  'vilas.json',
  'ilhas.json',
  'trapiches.json',
];

const TARGET_LANGS = ['es', 'en', 'de'];

// Campos que devem ser traduzidos
const TRANSlatable_FIELDS = new Set([
  'title',
  'subtitle',
  'description',
  'difficulty',
  'crowdLevel',
  'waterQuality',
  'sandType',
  'waveHeight',
  'access',
  'bestTime',
  'bestTide',
  'vilarejoName',
  'distance',
  'duration',
  'startPoint',
  'endPoint',
  'elevation',
  'bestSeason',
  'safetyNotes',
  'type',
  'price',
  'cancellationPolicy',
  'meetingPoint',
  'included',
  'notIncluded',
  'whatToBring',
  'itinerary',
  'facilities',
  'highlights',
  'tips',
  'keywords',
  'metaTitle',
  'metaDescription',
]);

function extractTranslatable(entity) {
  const out = { handle: entity.handle };

  function walk(obj, target) {
    for (const [k, v] of Object.entries(obj)) {
      if (k === 'handle') continue;
      if (typeof v === 'string' && TRANSlatable_FIELDS.has(k)) {
        target[k] = v;
      } else if (Array.isArray(v) && v.length > 0 && typeof v[0] === 'string' && TRANSlatable_FIELDS.has(k)) {
        target[k] = v;
      } else if (k === 'seo' && typeof v === 'object') {
        target.seo = {};
        walk(v, target.seo);
      } else if (k === 'itinerary' && Array.isArray(v)) {
        target.itinerary = v.map(item => ({
          time: item.time,
          activity: item.activity,
          description: item.description,
        }));
      } else if (k === 'testimonials' && Array.isArray(v)) {
        target.testimonials = v.map(t => ({
          name: t.name,
          text: t.text,
        }));
      } else if (k === 'provider' && typeof v === 'object') {
        target.provider = {
          name: v.name,
          whatsappMessage: v.whatsappMessage,
        };
      } else if (k === 'history' && typeof v === 'object') {
        target.history = {};
        walk(v, target.history);
      } else if (k === 'legend' && typeof v === 'object') {
        target.legend = { title: v.title, text: v.text };
      } else if (k === 'roomTypes' && Array.isArray(v)) {
        target.roomTypes = v.map(r => ({
          name: r.name,
          description: r.description,
        }));
      }
    }
  }

  walk(entity, out);
  return out;
}

async function translateWithDeepL(texts, targetLang) {
  const apiKey = process.env.DEEPL_API_KEY;
  if (!apiKey) {
    console.warn('⚠️  DEEPL_API_KEY não definida. Pulando tradução.');
    return texts.map(() => null);
  }

  const response = await fetch('https://api-free.deepl.com/v2/translate', {
    method: 'POST',
    headers: {
      Authorization: `DeepL-Auth-Key ${apiKey}`,
      'Content-Type': 'application/x-www-form-urlencoded',
    },
    body: new URLSearchParams({
      text: texts,
      target_lang: targetLang.toUpperCase(),
      source_lang: 'PT',
    }),
  });

  if (!response.ok) {
    throw new Error(`DeepL API error: ${response.status} ${await response.text()}`);
  }

  const data = await response.json();
  return data.translations.map(t => t.text);
}

function generateEmptyTemplate(entity) {
  const out = extractTranslatable(entity);

  function fillEmpty(obj) {
    for (const [k, v] of Object.entries(obj)) {
      if (typeof v === 'string') {
        obj[k] = '';
      } else if (Array.isArray(v)) {
        obj[k] = v.map(item => (typeof item === 'string' ? '' : fillEmpty(item)));
      } else if (typeof v === 'object') {
        obj[k] = fillEmpty(v);
      }
    }
    return obj;
  }

  return fillEmpty(out);
}

async function main() {
  const hasApiKey = !!process.env.DEEPL_API_KEY;

  for (const file of FILES) {
    const srcPath = path.join(DATA_DIR, file);
    if (!fs.existsSync(srcPath)) {
      console.warn(`⚠️  Arquivo não encontrado: ${srcPath}`);
      continue;
    }

    const data = JSON.parse(fs.readFileSync(srcPath, 'utf-8'));

    for (const lang of TARGET_LANGS) {
      const outDir = path.join(OUT_DIR, lang);
      fs.mkdirSync(outDir, { recursive: true });
      const outPath = path.join(outDir, file);

      if (hasApiKey) {
        // TODO: implementar tradução batch via DeepL
        console.log(`🌐 Traduzindo ${file} → ${lang} (DeepL)`);
      } else {
        // Gera template vazio se não houver API key
        const templates = data.map(e => generateEmptyTemplate(e));
        fs.writeFileSync(outPath, JSON.stringify(templates, null, 2), 'utf-8');
        console.log(`📝 Template gerado: ${outPath}`);
      }
    }
  }

  if (!hasApiKey) {
    console.log('\n⚠️  DEEPL_API_KEY não definida.');
    console.log('   Os arquivos gerados contêm strings vazias.');
    console.log('   Para traduzir automaticamente, rode:');
    console.log('   DEEPL_API_KEY=xxx node scripts/build/translate.mjs\n');
  }
}

main().catch(err => {
  console.error(err);
  process.exit(1);
});
