#!/usr/bin/env node
/**
 * Traduz posts MDX PT → EN/ES via Google Translate API
 * Lida com formato: export const frontmatter = { ... } + corpo MDX
 */

import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

const API_KEY = process.env.GOOGLE_TRANSLATE_API_KEY;
if (!API_KEY) throw new Error('GOOGLE_TRANSLATE_API_KEY env var is required');
const API_URL = `https://translation.googleapis.com/language/translate/v2?key=${API_KEY}`;

const SRC_DIR = path.resolve(__dirname, '../../app/src/content/blog/pt');
const TARGETS = {
  en: path.resolve(__dirname, '../../app/src/content/blog/en'),
  es: path.resolve(__dirname, '../../app/src/content/blog/es'),
  de: path.resolve(__dirname, '../../app/src/content/blog/de'),
  fr: path.resolve(__dirname, '../../app/src/content/blog/fr'),
};

const args = process.argv.slice(2);
const langsArg = args.find(a => a.startsWith('--lang='));
const langs = langsArg ? langsArg.replace('--lang=', '').split(',') : ['en', 'es'];
const dryRun = args.includes('--dry-run');

/* ─── API ─── */

async function translateBatch(texts, targetLang) {
  if (!texts.length) return [];
  const res = await fetch(API_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ q: texts, source: 'pt', target: targetLang, format: 'text' }),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}: ${(await res.text()).substring(0, 200)}`);
  const data = await res.json();
  return data.data.translations.map(t => t.translatedText);
}

/* ─── Parse frontmatter export ─── */

function extractFrontmatterExport(text) {
  const match = text.match(/^(import[\s\S]*?\n)?(export\s+const\s+frontmatter\s*=\s*\{[\s\S]*?\};)/);
  if (!match) return { imports: '', frontmatterBlock: null, body: text };
  return {
    imports: match[1] || '',
    frontmatterBlock: match[2],
    body: text.slice(match[0].length),
  };
}

function parseFrontmatterFields(block) {
  // Remove "export const frontmatter = {" e "};"
  const inner = block.replace(/^export\s+const\s+frontmatter\s*=\s*\{/, '').replace(/\};\s*$/, '');
  const fields = [];

  // Regex para capturar: key: 'value' ou key: "value" ou key: [...] ou key: number
  const regex = /([a-zA-Z0-9_]+):\s*(('[^']*')|("[^"]*")|(\[[\s\S]*?\])|(\d+)|(true|false))/g;
  let m;
  while ((m = regex.exec(inner)) !== null) {
    const key = m[1];
    const rawValue = m[2].trim();
    let cleanText = rawValue;
    if (rawValue.startsWith("'") || rawValue.startsWith('"')) {
      cleanText = rawValue.slice(1, -1);
    }
    fields.push({ key, rawValue, cleanText });
  }
  return fields;
}

function buildFrontmatterBlock(fields) {
  const lines = fields.map(({ key, rawValue, cleanText }) => {
    // Campos não-textuais: mantêm valor original
    if (rawValue.startsWith('[') || rawValue === 'true' || rawValue === 'false' || /^\d+$/.test(rawValue)) {
      return `  ${key}: ${rawValue},`;
    }
    // Texto traduzido: aspas simples, escapa aspas simples internas
    const escaped = cleanText.replace(/'/g, "\\'");
    return `  ${key}: '${escaped}',`;
  });
  return `export const frontmatter = {\n${lines.join('\n')}\n};`;
}

/* ─── MDX body ─── */

function protectAndTranslate(body, targetLang) {
  const placeholders = new Map();
  let counter = 0;
  const save = (text) => {
    const key = `__P${counter++}__`;
    placeholders.set(key, text);
    return key;
  };

  let working = body;
  working = working.replace(/```[\s\S]*?```/g, save);
  working = working.replace(/<[A-Za-z][\s\S]*?<\/[A-Za-z][^>]*>/g, save);
  working = working.replace(/<[A-Za-z][^>]*\/>/g, save);
  working = working.replace(/`[^`]+`/g, save);

  const lines = working.split('\n');
  const chunks = [];
  let current = '';
  const flush = () => { if (current.trim()) chunks.push(current.trimEnd()); current = ''; };

  let inTable = false, tableBlock = '';
  for (const line of lines) {
    if (/^__P\d+__$/.test(line.trim())) { flush(); chunks.push({ protected: true, key: line.trim() }); continue; }
    if (line.startsWith('|')) { inTable = true; tableBlock += line + '\n'; continue; }
    if (inTable && !line.startsWith('|')) { inTable = false; if (tableBlock.trim()) chunks.push(tableBlock.trimEnd()); tableBlock = ''; }
    if (line.trim() === '') { flush(); continue; }
    if (/^(#{1,6}\s|---+|===+)/.test(line)) { flush(); chunks.push(line); continue; }
    current += line + '\n';
  }
  flush();
  if (tableBlock.trim()) chunks.push(tableBlock.trimEnd());

  const textChunks = chunks.filter(c => typeof c === 'string');
  if (!textChunks.length) return body;

  return (async () => {
    const translated = await translateBatch(textChunks, targetLang);
    const map = new Map();
    for (let i = 0; i < textChunks.length; i++) map.set(textChunks[i], translated[i]);

    const result = [];
    for (const chunk of chunks) {
      if (typeof chunk === 'string') {
        result.push(map.get(chunk) || chunk);
      } else {
        result.push(placeholders.get(chunk.key) || chunk.key);
      }
    }
    return result.join('\n\n');
  })();
}

/* ─── Main ─── */

async function translateFile(filename, targetLang) {
  const content = fs.readFileSync(path.join(SRC_DIR, filename), 'utf-8');
  const { imports, frontmatterBlock, body } = extractFrontmatterExport(content);

  // Traduz frontmatter
  let newFmBlock = frontmatterBlock;
  if (frontmatterBlock) {
    const fields = parseFrontmatterFields(frontmatterBlock);
    const textKeys = new Set(['title', 'description', 'excerpt', 'meta_title', 'meta_description']);
    const toTranslate = fields.filter(f => textKeys.has(f.key));

    if (toTranslate.length) {
      const translated = await translateBatch(toTranslate.map(t => t.cleanText), targetLang);
      for (let i = 0; i < toTranslate.length; i++) {
        const field = fields.find(f => f.key === toTranslate[i].key);
        if (field) field.cleanText = translated[i];
      }
    }
    newFmBlock = buildFrontmatterBlock(fields);
  }

  // Traduz body
  const newBody = await protectAndTranslate(body, targetLang);

  const output = imports + newFmBlock + '\n\n' + newBody;

  if (!dryRun) {
    const outDir = TARGETS[targetLang];
    fs.mkdirSync(outDir, { recursive: true });
    fs.writeFileSync(path.join(outDir, filename), output, 'utf-8');
  }
  return output;
}

async function main() {
  const files = fs.readdirSync(SRC_DIR).filter(f => f.endsWith('.mdx'));
  console.log(`📄 ${files.length} posts em blog/pt/`);
  console.log(`🌐 Alvos: ${langs.join(', ')}`);
  if (dryRun) console.log('🔍 DRY-RUN');

  for (const lang of langs) {
    console.log(`\n▶ ${lang.toUpperCase()}...`);
    for (const file of files) {
      try {
        await translateFile(file, lang);
        console.log(`  ✅ ${file}`);
      } catch (err) {
        console.log(`  ❌ ${file}: ${err.message}`);
      }
    }
  }
}

main().catch(console.error);
