import sharp from 'sharp';
import { readdir, stat, rename, unlink } from 'fs/promises';
import path from 'path';

const DIR = 'app/public/acervo/casamentos';
const MAX_WIDTH = 1920;
const QUALITY = 78;

const files = (await readdir(DIR)).filter(f => /^foto_\d+_pg\d+\.(jpe?g|png)$/i.test(f));
files.sort();

let totalBefore = 0;
let totalAfter = 0;

for (const file of files) {
  const inPath = path.join(DIR, file);
  const ext = path.extname(file).toLowerCase();
  const base = path.basename(file, ext);
  const isPng = ext === '.png';
  const outPath = isPng ? path.join(DIR, `${base}.jpeg`) : inPath;
  const tmpPath = path.join(DIR, `${base}.__tmp__.jpeg`);

  const beforeSize = (await stat(inPath)).size;
  totalBefore += beforeSize;

  await sharp(inPath)
    .rotate()
    .resize({ width: MAX_WIDTH, height: MAX_WIDTH, fit: 'inside', withoutEnlargement: true })
    .jpeg({ quality: QUALITY, mozjpeg: true, progressive: true })
    .toFile(tmpPath);

  if (isPng) {
    await unlink(inPath);
  }
  await rename(tmpPath, outPath);

  const afterSize = (await stat(outPath)).size;
  totalAfter += afterSize;

  const kbBefore = (beforeSize / 1024).toFixed(0);
  const kbAfter = (afterSize / 1024).toFixed(0);
  const pct = ((1 - afterSize / beforeSize) * 100).toFixed(0);
  const renamed = isPng ? `  -> ${path.basename(outPath)}` : '';
  console.log(`${file.padEnd(22)} ${kbBefore.padStart(5)}KB -> ${kbAfter.padStart(4)}KB  (-${pct}%)${renamed}`);
}

const mbBefore = (totalBefore / 1024 / 1024).toFixed(1);
const mbAfter = (totalAfter / 1024 / 1024).toFixed(1);
console.log(`\nTotal: ${mbBefore}MB -> ${mbAfter}MB  (-${((1 - totalAfter / totalBefore) * 100).toFixed(0)}%)`);
console.log(`Arquivos: ${files.length}`);
