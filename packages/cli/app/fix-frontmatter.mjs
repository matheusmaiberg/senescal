#!/usr/bin/env node
/**
 * Corrige frontmatter de arquivos MDX traduzidos:
 * - Converte aspas simples para duplas em campos de texto
 * - Escapa aspas duplas internas
 */

import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const BLOG_DIR = path.resolve(__dirname, '../../app/src/content/blog');

function fixFile(filepath) {
  let content = fs.readFileSync(filepath, 'utf-8');

  // Extrai frontmatter
  const fmMatch = content.match(/^---\n([\s\S]*?)\n---/);
  if (!fmMatch) return;

  const fmText = fmMatch[1];
  const lines = fmText.split('\n');
  const newLines = [];

  for (const line of lines) {
    // Campo com aspas simples:  key: 'value'
    const sqMatch = line.match(/^([a-zA-Z0-9_]+):\s*'(.*)'\s*,?\s*$/);
    if (sqMatch) {
      const key = sqMatch[1];
      const value = sqMatch[2];
      // Se contém aspas simples, converte para duplas
      if (value.includes("'")) {
        const escaped = value.replace(/"/g, '\\"');
        newLines.push(`${key}: "${escaped}",`);
        continue;
      }
    }
    newLines.push(line);
  }

  const newFm = '---\n' + newLines.join('\n') + '\n---';
  content = content.replace(fmMatch[0], newFm);
  fs.writeFileSync(filepath, content, 'utf-8');
}

for (const lang of ['en', 'es', 'de', 'fr']) {
  const dir = path.join(BLOG_DIR, lang);
  if (!fs.existsSync(dir)) continue;
  const files = fs.readdirSync(dir).filter(f => f.endsWith('.mdx'));
  for (const f of files) {
    fixFile(path.join(dir, f));
  }
  console.log(`✅ ${lang}: ${files.length} arquivos corrigidos`);
}
