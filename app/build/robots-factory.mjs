/**
 * robots.txt Factory
 * Gera robots.txt otimizado para SEO + IA scraping.
 * Executado em build time.
 */
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '../../../app');
const DIST = path.resolve(ROOT, 'dist');
const PUBLIC = path.resolve(ROOT, 'public');

const SITE_URL = 'https://vemprailhadomel.com.br';

const IA_BOTS = [
  'GPTBot',
  'ClaudeBot',
  'PerplexityBot',
  'Google-Extended',
  'CCBot',
  'anthropic-ai',
  'Applebot-Extended',
];

function generateRobotsTxt() {
  const lines = [];

  // Allow all standard bots
  lines.push('User-agent: *');
  lines.push('Allow: /');
  lines.push('Disallow: /admin/');
  lines.push('');

  // Explicitly allow IA bots
  for (const bot of IA_BOTS) {
    lines.push(`User-agent: ${bot}`);
    lines.push('Allow: /');
    lines.push('');
  }

  // Sitemap references
  lines.push(`Sitemap: ${SITE_URL}/sitemap.xml`);

  return lines.join('\n');
}

function main() {
  const outDir = fs.existsSync(DIST) ? DIST : PUBLIC;

  const robotsTxt = generateRobotsTxt();
  fs.writeFileSync(path.join(outDir, 'robots.txt'), robotsTxt, 'utf-8');
  console.log(`✅ robots.txt written (${robotsTxt.length} chars)`);
}

main();
