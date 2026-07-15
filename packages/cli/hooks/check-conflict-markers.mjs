#!/usr/bin/env node
/**
 * check-conflict-markers.mjs — Bloqueia commit com marcadores de conflito NÃO-resolvidos.
 *
 * CAMADA 1 do endurecimento contra a regressão de 2026-07 (PRs #102→#107
 * carregaram packages/cli/src/github/sync/pr.mjs com 12 marcadores
 * `<<<<<<<`/`=======`/`>>>>>>>` commitados): um `git merge` mal-resolvido +
 * `git commit` inseriu marcadores que nenhum gate existente pegou, e eles
 * sobreviveram 3 merges no master. Este check varre os arquivos STAGED e recusa
 * o commit na ORIGEM (commit local), antes que código quebrado chegue a um PR.
 *
 * Sinal confiável: os BOOKENDS `<<<<<<<` e `>>>>>>>` (e o `|||||||` do diff3)
 * NUNCA aparecem em conteúdo legítimo em nenhuma linguagem/markup. O separador
 * `=======` (7 `=`) só é reportado quando o arquivo também tem um bookend —
 * evita falso-positivo em régua setext de Markdown (`Heading\n=======`). Um
 * conflito real sempre tem os bookends, então nada se perde com o gate.
 *
 * Desacoplado e puro: findConflictMarkers(content) é exportada para teste
 * (node --test). main() só roda como script (guard import.meta.url), igual ao
 * pretool-package-manager.mjs. Fail-open: falha de leitura (binário, permissão)
 * não trava commit legítimo — os outros gates do pre-commit cuidam do resto.
 */

import fs from 'node:fs';
import path from 'node:path';
import { execSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';

// Bookends + marcador diff3: 7 chars no início da linha seguidos de espaço ou EOL.
// Não-ambíguos — sem significado legítimo em qq linguagem/markup.
const HARD_MARKER = /^(<<<<<<<|>>>>>>>|\|\|\|\|\|\|\|)( |$)/;
// Separador do git: exatamente 7 `=` (régua .md setext colidiria → gated abaixo).
const SEPARATOR = /^={7}( |$)/;

/**
 * Acha marcadores de conflito de merge num conteúdo de texto. PURA — sem fs/rede.
 *
 * @param {string} content
 * @returns {Array<{ line: number, text: string }>}
 */
export function findConflictMarkers(content) {
  const lines = String(content ?? '').split(/\r?\n/);
  const hits = [];
  for (let i = 0; i < lines.length; i++) {
    if (HARD_MARKER.test(lines[i])) hits.push({ line: i + 1, text: lines[i] });
  }
  // Separador `=======` só conta se houver bookend no MESMO arquivo (conflito real).
  // Evita flaggear régua setext de Markdown isolada.
  if (hits.length > 0) {
    for (let i = 0; i < lines.length; i++) {
      if (SEPARATOR.test(lines[i]) && !HARD_MARKER.test(lines[i])) {
        hits.push({ line: i + 1, text: lines[i] });
      }
    }
    hits.sort((a, b) => a.line - b.line);
  }
  return hits;
}

function stagedFiles() {
  try {
    return execSync('git diff --cached --name-only --diff-filter=ACMR', { encoding: 'utf8' })
      .split(/\r?\n/).filter(Boolean);
  } catch {
    return [];
  }
}

function main() {
  const root = process.cwd();
  const staged = stagedFiles();
  let any = false;
  for (const rel of staged) {
    let content;
    try {
      content = fs.readFileSync(path.join(root, rel), 'utf8');
    } catch {
      continue; // binário/ilegível/sem permissão — fail-open
    }
    const hits = findConflictMarkers(content);
    if (hits.length) {
      any = true;
      for (const h of hits) console.error(`  ${rel}:${h.line}: ${h.text.trim()}`);
    }
  }
  if (any) {
    console.error('');
    console.error('Marcadores de conflito de merge NÃO-resolvidos nos arquivos acima.');
    console.error('Resolva o conflito (remova os marcadores) e commite novamente.');
    console.error('Para emergência: git commit --no-verify');
    process.exit(1);
  }
}

// Só roda o scan quando invocado como script (não no import do teste).
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main();
}
