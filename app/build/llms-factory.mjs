/**
 * llms.txt + llms-full.txt Factory
 * Gera arquivos para consumo por IA (ChatGPT, Claude, Perplexity, Gemini)
 * Executado em build time.
 */
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '../../../app');
const DIST = path.resolve(ROOT, 'dist');
const PUBLIC = path.resolve(ROOT, 'public');

const SITE = {
  name: 'Vem Pra Ilha do Mel',
  url: 'https://vemprailhadomel.com.br',
  description:
    'Guia turistico completo e independente da Ilha do Mel, litoral do Parana, Brasil. Praias, trilhas, pousadas, restaurantes, passeios e dicas praticas para planejar sua viagem.',
};

/* ─── Load data ─── */
function loadJSON(name) {
  const p = path.resolve(ROOT, 'src/data', name);
  if (!fs.existsSync(p)) return [];
  return JSON.parse(fs.readFileSync(p, 'utf-8'));
}

const praias = loadJSON('praias.json').filter((e) => e.status === 'published');
const trilhas = loadJSON('trilhas.json').filter((e) => e.status === 'published');
const atracoes = loadJSON('atracoes.json').filter((e) => e.status === 'published');
const passeios = loadJSON('passeios.json').filter((e) => e.status === 'published');
const pousadas = loadJSON('pousadas.json').filter((e) => e.status === 'published');
const restaurantes = loadJSON('restaurantes.json').filter((e) => e.status === 'published');
const morros = loadJSON('morros.json').filter((e) => e.status === 'published');
const vilas = loadJSON('vilas.json').filter((e) => e.status === 'published');

const allEntities = [
  ...praias.map((e) => ({ ...e, category: 'praia' })),
  ...trilhas.map((e) => ({ ...e, category: 'trilha' })),
  ...atracoes.map((e) => ({ ...e, category: 'atracao' })),
  ...passeios.map((e) => ({ ...e, category: 'passeio' })),
  ...pousadas.map((e) => ({ ...e, category: 'pousada' })),
  ...restaurantes.map((e) => ({ ...e, category: 'restaurante' })),
  ...morros.map((e) => ({ ...e, category: 'morro' })),
  ...vilas.map((e) => ({ ...e, category: 'vila' })),
];

/* ─── llms.txt (index) ─── */
function generateLLMsTxt() {
  const lines = [
    `# ${SITE.name}`,
    ``,
    `> ${SITE.description}`,
    ``,
    `## Resources`,
    ``,
    `- Home: ${SITE.url}/`,
    `- Guia Completo: ${SITE.url}/guia-completo`,
    `- Experiencias: ${SITE.url}/experiencias`,
    `- O que fazer: ${SITE.url}/o-que-fazer`,
    ``,
    `### Entities`,
    ``,
  ];

  for (const entity of allEntities) {
    const url = `${SITE.url}/${entity.category}/${entity.handle}`;
    lines.push(`- [${entity.title}](${url}) — ${entity.subtitle || entity.category}`);
  }

  lines.push('');
  lines.push('### Blog Posts');
  lines.push('');

  const blogDir = path.resolve(ROOT, 'src/content/blog');
  if (fs.existsSync(blogDir)) {
    const files = fs.readdirSync(blogDir).filter((f) => f.endsWith('.mdx'));
    for (const file of files) {
      const slug = file.replace('.mdx', '');
      const content = fs.readFileSync(path.join(blogDir, file), 'utf-8');
      const titleMatch = content.match(/^#\s+(.+)$/m);
      const title = titleMatch ? titleMatch[1] : slug;
      lines.push(`- [${title}](${SITE.url}/blog/${slug})`);
    }
  }

  lines.push('');
  lines.push('---');
  lines.push('');
  lines.push(`Generated: ${new Date().toISOString()}`);
  lines.push(`Total entities: ${allEntities.length}`);

  return lines.join('\n');
}

/* ─── llms-full.txt (complete content) ─── */
function generateLLMsFullTxt() {
  const sections = [`# ${SITE.name}\n`, SITE.description, ''];

  sections.push('## Entities\n');
  for (const entity of allEntities) {
    sections.push(`### ${entity.title}`);
    sections.push(`Category: ${entity.category}`);
    sections.push(`URL: ${SITE.url}/${entity.category}/${entity.handle}`);
    if (entity.subtitle) sections.push(`Subtitle: ${entity.subtitle}`);
    if (entity.description) sections.push(`Description: ${entity.description}`);
    if (entity.highlights?.length) sections.push(`Highlights: ${entity.highlights.join('; ')}`);
    if (entity.tips?.length) sections.push(`Tips: ${entity.tips.join('; ')}`);
    sections.push('');
  }

  sections.push('## Blog Posts\n');
  const blogDir = path.resolve(ROOT, 'src/content/blog');
  if (fs.existsSync(blogDir)) {
    const files = fs.readdirSync(blogDir).filter((f) => f.endsWith('.mdx'));
    for (const file of files) {
      const content = fs.readFileSync(path.join(blogDir, file), 'utf-8');
      const titleMatch = content.match(/^#\s+(.+)$/m);
      const title = titleMatch ? titleMatch[1] : file.replace('.mdx', '');
      sections.push(`### ${title}`);
      sections.push(content.replace(/---[\s\S]*?---/, '').trim());
      sections.push('');
    }
  }

  sections.push('---');
  sections.push(`Generated: ${new Date().toISOString()}`);
  return sections.join('\n');
}

/* ─── Write ─── */
function main() {
  const outDir = fs.existsSync(DIST) ? DIST : PUBLIC;

  const llmsTxt = generateLLMsTxt();
  fs.writeFileSync(path.join(outDir, 'llms.txt'), llmsTxt, 'utf-8');
  console.log(`✅ llms.txt written (${llmsTxt.length} chars)`);

  const llmsFullTxt = generateLLMsFullTxt();
  fs.writeFileSync(path.join(outDir, 'llms-full.txt'), llmsFullTxt, 'utf-8');
  console.log(`✅ llms-full.txt written (${llmsFullTxt.length} chars)`);
}

main();
