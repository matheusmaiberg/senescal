#!/usr/bin/env node
/**
 * Converte imagens JPEG/PNG para WebP usando sharp
 * Gera versões otimizadas mantendo originais como fallback
 *
 * Uso: node scripts/optimize-images.mjs
 */

import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import sharp from 'sharp';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const IMAGES_DIR = path.resolve(__dirname, '../../app/public/images');

const QUALITY = 80;

async function optimizeImage(filepath) {
  const ext = path.extname(filepath).toLowerCase();
  if (!['.jpg', '.jpeg', '.png'].includes(ext)) return;

  const basename = path.basename(filepath, ext);
  const webpPath = path.join(path.dirname(filepath), `${basename}.webp`);

  // Pula se WebP já existe e é mais recente
  if (fs.existsSync(webpPath)) {
    const origStat = fs.statSync(filepath);
    const webpStat = fs.statSync(webpPath);
    if (webpStat.mtime > origStat.mtime) {
      console.log(`  ⏭️  ${basename}.webp (já otimizado)`);
      return;
    }
  }

  try {
    await sharp(filepath)
      .webp({ quality: QUALITY, effort: 6 })
      .toFile(webpPath);

    const origSize = fs.statSync(filepath).size;
    const webpSize = fs.statSync(webpPath).size;
    const saving = ((1 - webpSize / origSize) * 100).toFixed(1);

    console.log(`  ✅ ${basename}${ext} → ${basename}.webp (${saving}% menor)`);
  } catch (err) {
    console.log(`  ❌ ${basename}${ext}: ${err.message}`);
  }
}

async function processDir(dir) {
  const entries = fs.readdirSync(dir, { withFileTypes: true });
  for (const entry of entries) {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      await processDir(fullPath);
    } else {
      await optimizeImage(fullPath);
    }
  }
}

async function main() {
  console.log('🖼️  Otimizando imagens para WebP...\n');
  await processDir(IMAGES_DIR);
  console.log('\n✅ Concluído!');
}

main().catch(console.error);
