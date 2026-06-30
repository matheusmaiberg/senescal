/**
 * content/check/internal-links.mjs
 *
 * C7 — Detecta hrefs internos em MDX que não têm correspondente em dist/.
 *
 * Extrai hrefs começando com '/' dos arquivos MDX.
 * Gera lista de slugs existentes a partir de dist/ (diretórios e arquivos HTML).
 * Compara: href sem correspondente no dist → aviso.
 *
 * Zero HTTP — apenas filesystem.
 *
 * severity: 'warn'
 * when: ['post-build']
 */

import fsSync from 'node:fs';
import nodePath from 'node:path';
import { glob } from '#lib/fs';

const IGNORE = ['node_modules/**', '.git/**', '**/node_modules/**'];

// Padrões para extrair hrefs internos de MDX/JSX
// Captura: href="/algo", href='/algo', href={'/algo'}, to="/algo"
const HREF_PATTERNS = [
  /href\s*=\s*["'](\/[^"'#?]*)["']/g,
  /href\s*=\s*\{['"`](\/[^'"`#?]*)['"`]\}/g,
  /to\s*=\s*["'](\/[^"'#?]*)["']/g,
];

// Prefixos a ignorar (assets, APIs, âncoras)
const SKIP_PREFIXES = [
  '/api/',
  '/images/',
  '/fonts/',
  '/icons/',
  '/favicon',
  '/_',
  '/static/',
];

/**
 * Extrai todos os hrefs internos de um arquivo MDX.
 * @param {string} content
 * @returns {string[]}
 */
function extractInternalHrefs(content) {
  const hrefs = new Set();

  for (const pattern of HREF_PATTERNS) {
    const re = new RegExp(pattern.source, pattern.flags);
    let m;
    while ((m = re.exec(content)) !== null) {
      const href = m[1].replace(/\\/g, '/');
      if (SKIP_PREFIXES.some(p => href.startsWith(p))) continue;
      // Normaliza trailing slash
      const normalized = href === '/' ? href : href.replace(/\/$/, '');
      hrefs.add(normalized);
    }
  }

  return [...hrefs];
}

/**
 * Constrói o conjunto de slugs/paths acessíveis em dist/.
 * Inclui: diretórios (como /slug/) e arquivos .html (como /slug.html → /slug).
 * @param {string} distDir
 * @returns {Set<string>}
 */
function buildDistPaths(distDir) {
  const paths = new Set();
  paths.add('/'); // raiz sempre acessível

  try {
    fsSync.accessSync(distDir);
  } catch {
    return paths;
  }

  function walk(dir, base) {
    let entries;
    try {
      entries = fsSync.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }

    for (const entry of entries) {
      const relPath = `${base}/${entry.name}`;

      if (entry.isDirectory()) {
        paths.add(`/${entry.name}` === relPath ? relPath : relPath);
        walk(nodePath.join(dir, entry.name), relPath);
      } else if (entry.isFile() && entry.name.endsWith('.html')) {
        const slug = relPath.replace(/\/index\.html$/, '').replace(/\.html$/, '');
        paths.add(slug || '/');
      }
    }
  }

  walk(distDir, '');
  return paths;
}

export default {
  name: 'check-internal-links',
  description: 'Hrefs internos em MDX devem ter correspondente em dist/ (zero HTTP)',
  severity: 'warn',
  when: ['post-build'],

  async run({ log, paths }) {
    const warnings = [];
    const openQuestions = [];

    // Verifica dist/
    let distExists = false;
    try {
      fsSync.accessSync(paths.dist);
      distExists = true;
    } catch {
      openQuestions.push(
        `dist/ não encontrado em ${paths.dist} — execute o build antes de rodar este check`
      );
      return {
        ok: true,
        open_questions: openQuestions,
      };
    }

    // Constrói mapa de paths acessíveis em dist/
    const distPaths = buildDistPaths(paths.dist);
    log.debug(`${distPaths.size} path(s) encontrado(s) em dist/`);

    // Diretório de conteúdo
    const contentDir = nodePath.join(paths.root, 'app', 'src', 'content');
    let effectiveDir = contentDir;
    try {
      fsSync.accessSync(contentDir);
    } catch {
      effectiveDir = paths.content;
    }

    const files = await glob('**/*.mdx', { cwd: effectiveDir, ignore: IGNORE });

    // Hrefs quebrados únicos
    const brokenLinks = new Map(); // href → arquivos que o usam

    for (const rel of files) {
      const absPath = nodePath.join(effectiveDir, rel);
      let content;
      try {
        content = fsSync.readFileSync(absPath, 'utf8');
      } catch {
        continue;
      }

      const hrefs = extractInternalHrefs(content);
      const displayPath = nodePath.relative(paths.root, absPath).replace(/\\/g, '/');

      for (const href of hrefs) {
        // Verifica path exato e com trailing slash
        const exists =
          distPaths.has(href) ||
          distPaths.has(`${href}/`) ||
          distPaths.has(`${href}/index`) ||
          // Para paths com locale (ex: /en/slug)
          distPaths.has(href.replace(/^\/[a-z]{2}\//, '/'));

        if (!exists) {
          if (!brokenLinks.has(href)) brokenLinks.set(href, []);
          brokenLinks.get(href).push(displayPath);
        }
      }
    }

    for (const [href, usedIn] of brokenLinks) {
      warnings.push(
        `${href}: sem correspondente em dist/ (usado em: ${usedIn.slice(0, 3).join(', ')}` +
        (usedIn.length > 3 ? ` +${usedIn.length - 3}` : '') + ')'
      );
    }

    log.info(
      `${files.length} MDX verificado(s), ` +
      `${brokenLinks.size} href(s) interno(s) sem correspondente em dist/`
    );

    if (warnings.length) {
      return {
        ok: false,
        message: `${warnings.length} href(s) interno(s) sem correspondente em dist/`,
        fix_hint: 'Corrigir os hrefs para apontar para slugs existentes, ou criar as páginas faltantes',
        details: warnings,
        open_questions: openQuestions.length ? openQuestions : undefined,
      };
    }

    return {
      ok: true,
      open_questions: openQuestions.length ? openQuestions : undefined,
    };
  },
};
