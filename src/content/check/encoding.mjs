/**
 * content/check/encoding.mjs
 *
 * C2 — Detecta arquivos com BOM (UTF-8 BOM, UTF-16 LE, UTF-16 BE).
 * Varre .md, .mdx, .json, .js, .mjs em scripts/, src/content/ e raiz.
 *
 * severity: 'error'
 * when: ['manual', 'pre-deploy']
 */

import fsSync from 'node:fs';
import nodePath from 'node:path';
import { glob } from '#lib/fs';
import { pickForContext } from '#lib/elicitation';

// BOMs conhecidos: [descrição, bytes em hex]
const BOMS = [
  { name: 'UTF-8 BOM',   bytes: [0xef, 0xbb, 0xbf] },
  { name: 'UTF-16 LE',   bytes: [0xff, 0xfe] },
  { name: 'UTF-16 BE',   bytes: [0xfe, 0xff] },
];

const EXTENSIONS = ['**/*.md', '**/*.mdx', '**/*.json', '**/*.js', '**/*.mjs'];

const IGNORE = [
  'node_modules/**',
  '.git/**',
  '.pnpm/**',
  '**/node_modules/**',
  '**/.pnpm/**',
];

/**
 * Lê os primeiros bytes de um arquivo e detecta BOM.
 * @param {string} filePath
 * @returns {{ detected: boolean, bomName: string|null }}
 */
function detectBom(filePath) {
  let buf;
  try {
    buf = fsSync.readFileSync(filePath); // Buffer (bytes raw)
  } catch {
    return { detected: false, bomName: null };
  }

  for (const bom of BOMS) {
    if (buf.length >= bom.bytes.length) {
      const match = bom.bytes.every((byte, i) => buf[i] === byte);
      if (match) return { detected: true, bomName: bom.name };
    }
  }
  return { detected: false, bomName: null };
}

export default {
  name: 'check-encoding',
  description: 'Detecta arquivos com BOM (UTF-8, UTF-16 LE, UTF-16 BE)',
  severity: 'error',
  when: ['manual', 'pre-deploy'],

  async run({ log, paths }) {
    const errors = [];

    // Diretórios a varrer
    const scanDirs = [
      { dir: paths.scripts, label: 'scripts' },
      { dir: nodePath.join(paths.root, 'app', 'src', 'content'), label: 'src/content' },
      { dir: paths.root, label: 'root', depth: 1 },
    ];

    for (const { dir, label, depth } of scanDirs) {
      // Verifica se o diretório existe
      try {
        fsSync.accessSync(dir);
      } catch {
        log.debug(`Diretório não encontrado, pulando: ${dir}`);
        continue;
      }

      for (const pattern of EXTENSIONS) {
        const files = await glob(pattern, { cwd: dir, ignore: IGNORE });

        for (const rel of files) {
          // Para o 'root', limita a profundidade 1 (apenas arquivos na raiz)
          if (depth === 1 && rel.includes('/')) continue;

          const absPath = nodePath.join(dir, rel);
          const { detected, bomName } = detectBom(absPath);

          if (detected) {
            const displayPath = nodePath.relative(paths.root, absPath).replace(/\\/g, '/');
            errors.push(`${displayPath}: BOM detectado (${bomName})`);
            log.warn(`BOM encontrado: ${displayPath} — ${bomName}`);
          }
        }
      }
    }

    if (errors.length) {
      return {
        ok: false,
        message: `${errors.length} arquivo(s) com BOM detectado(s)`,
        fix_hint: 'Re-salvar os arquivos em UTF-8 sem BOM. No VS Code: "Save with Encoding" → "UTF-8".',
        details: [
          ...errors,
          '',
          pickForContext('validacao', { mode: 'short' }),
        ],
      };
    }

    log.info('Nenhum BOM encontrado — encoding ok');
    return { ok: true };
  },
};
