/**
 * content/check/images-size.mjs
 *
 * C6 — Detecta imagens acima de 200KB em public/ e dist/.
 *
 * Varre imagens (jpg, jpeg, png, webp, gif, avif) em public/ e dist/.
 * Lista ofensoras com tamanho em KB.
 *
 * severity: 'warn'
 * when: ['post-build']
 */

import fsSync from 'node:fs';
import nodePath from 'node:path';
import { glob } from '#lib/fs';
import { pickForContext } from '#lib/elicitation';

const MAX_SIZE_KB = 200;
const MAX_SIZE_BYTES = MAX_SIZE_KB * 1024;

const IMAGE_PATTERNS = [
  '**/*.jpg',
  '**/*.jpeg',
  '**/*.png',
  '**/*.webp',
  '**/*.gif',
  '**/*.avif',
];

const IGNORE = [
  'node_modules/**',
  '.git/**',
  '**/node_modules/**',
];

/**
 * Retorna tamanho do arquivo em bytes, ou -1 se erro.
 */
function fileSize(filePath) {
  try {
    return fsSync.statSync(filePath).size;
  } catch {
    return -1;
  }
}

/**
 * Varre um diretório por imagens e retorna lista de ofensoras.
 */
async function scanDir(dir, root) {
  const offenders = [];

  try {
    fsSync.accessSync(dir);
  } catch {
    return offenders; // diretório não existe, skip silencioso
  }

  for (const pattern of IMAGE_PATTERNS) {
    const files = await glob(pattern, { cwd: dir, ignore: IGNORE });

    for (const rel of files) {
      const absPath = nodePath.join(dir, rel);
      const sizeBytes = fileSize(absPath);
      if (sizeBytes < 0) continue;

      if (sizeBytes > MAX_SIZE_BYTES) {
        const sizeKb = (sizeBytes / 1024).toFixed(1);
        const displayPath = nodePath.relative(root, absPath).replace(/\\/g, '/');
        offenders.push(`${displayPath}: ${sizeKb}KB (limite: ${MAX_SIZE_KB}KB)`);
      }
    }
  }

  return offenders;
}

export default {
  name: 'check-images-size',
  description: `Detecta imagens acima de ${MAX_SIZE_KB}KB em public/ e dist/`,
  severity: 'warn',
  when: ['post-build'],

  async run({ log, paths }) {
    const warnings = [];

    // Varre public/ (app/public ou raiz/public)
    const publicDirs = [
      nodePath.join(paths.root, 'app', 'public'),
      nodePath.join(paths.root, 'public'),
    ];

    for (const dir of publicDirs) {
      const found = await scanDir(dir, paths.root);
      warnings.push(...found);
    }

    // Varre dist/
    const distFound = await scanDir(paths.dist, paths.root);
    warnings.push(...distFound);

    // Remove duplicatas (arquivo pode aparecer em public/ e dist/)
    const unique = [...new Set(warnings)].sort();

    log.info(`${unique.length} imagem(ns) acima de ${MAX_SIZE_KB}KB encontrada(s)`);

    if (unique.length) {
      return {
        ok: false,
        message: `${unique.length} imagem(ns) acima de ${MAX_SIZE_KB}KB`,
        fix_hint: `Comprimir as imagens (TinyPNG, Squoosh, sharp) para abaixo de ${MAX_SIZE_KB}KB. Preferir WebP ou AVIF.`,
        details: [
          ...unique,
          '',
          pickForContext('risco', { mode: 'short' }),
        ],
      };
    }

    return { ok: true };
  },
};
