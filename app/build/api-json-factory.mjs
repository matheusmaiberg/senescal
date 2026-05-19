/**
 * API JSON Publica Factory
 * Gera arquivos JSON estaticos em /api/ para consumo por IA e devs.
 * Executado em build time.
 */
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '../../../app');
const DIST = path.resolve(ROOT, 'dist');

function loadJSON(name) {
  const p = path.resolve(ROOT, 'src/data', name);
  if (!fs.existsSync(p)) return [];
  return JSON.parse(fs.readFileSync(p, 'utf-8'));
}

const categories = [
  { name: 'praias', file: 'praias.json' },
  { name: 'trilhas', file: 'trilhas.json' },
  { name: 'atracoes', file: 'atracoes.json' },
  { name: 'passeios', file: 'passeios.json' },
  { name: 'pousadas', file: 'pousadas.json' },
  { name: 'restaurantes', file: 'restaurantes.json' },
  { name: 'morros', file: 'morros.json' },
  { name: 'vilas', file: 'vilas.json' },
  { name: 'ilhas', file: 'ilhas.json' },
  { name: 'trapiches', file: 'trapiches.json' },
];

function main() {
  const outDir = fs.existsSync(DIST) ? DIST : path.resolve(ROOT, 'public');
  const apiDir = path.join(outDir, 'api');
  fs.mkdirSync(apiDir, { recursive: true });

  const allPublished = [];

  for (const cat of categories) {
    const data = loadJSON(cat.file);
    const published = data.filter((e) => e.status === 'published');

    // Individual category file
    fs.writeFileSync(
      path.join(apiDir, `${cat.name}.json`),
      JSON.stringify({ count: published.length, data: published }, null, 2),
      'utf-8'
    );
    console.log(`✅ api/${cat.name}.json (${published.length} items)`);

    allPublished.push(...published.map((e) => ({ ...e, category: cat.name })));
  }

  // All entities combined
  fs.writeFileSync(
    path.join(apiDir, 'all.json'),
    JSON.stringify({ count: allPublished.length, data: allPublished }, null, 2),
    'utf-8'
  );
  console.log(`✅ api/all.json (${allPublished.length} items)`);
}

main();
