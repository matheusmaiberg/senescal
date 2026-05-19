/**
 * content/check/duplicate-slugs.mjs
 *
 * C11 — Detecta dois posts com o mesmo slug.
 *
 * Lê o campo `slug` do frontmatter de todos os MDX.
 * Se `slug` não estiver declarado, infere pelo nome do arquivo (sem extensão).
 * Detecta duplicatas por slug+locale para evitar falsos positivos
 * (mesmo slug em locales diferentes é esperado).
 *
 * severity: 'warn'
 * when: ['manual']
 */

import fsSync from 'node:fs';
import nodePath from 'node:path';
import { glob } from '#lib/fs';
import { pickForContext } from '#lib/elicitation';

const IGNORE = ['node_modules/**', '.git/**', '**/node_modules/**'];

/**
 * Extrai slug do frontmatter (JS export ou YAML) ou infere do filename.
 */
function extractSlug(content, filename) {
  // JS export
  const jsMatch = content.match(/export\s+const\s+frontmatter\s*=\s*\{([\s\S]*?)\};/m);
  if (jsMatch) {
    const slugM = jsMatch[1].match(/slug\s*:\s*['"]([^'"]+)['"]/);
    if (slugM) return slugM[1];
    // Infere do nome do arquivo
    return filename ? nodePath.basename(filename, nodePath.extname(filename)) : null;
  }

  // YAML
  const yamlMatch = content.match(/^---\r?\n([\s\S]*?)\r?\n---/m);
  if (yamlMatch) {
    const slugM = yamlMatch[1].match(/^slug\s*:\s*(.+)$/m);
    if (slugM) return slugM[1].trim().replace(/^['"]|['"]$/g, '');
    return filename ? nodePath.basename(filename, nodePath.extname(filename)) : null;
  }

  return filename ? nodePath.basename(filename, nodePath.extname(filename)) : null;
}

/**
 * Detecta locale a partir do caminho do arquivo.
 * Ex: blog/pt/foo.mdx → 'pt', blog/en/bar.mdx → 'en'
 * Se não detectado, retorna null.
 */
function detectLocale(relPath) {
  // Padrão: <algo>/<locale>/<arquivo>.mdx
  const m = relPath.match(/[/\\]([a-z]{2}(?:-[a-z]{2})?)[/\\][^/\\]+\.mdx$/);
  if (m) return m[1];

  // Padrão: nome de arquivo com sufixo de locale (*.pt-br.mdx)
  const suffixM = relPath.match(/\.([a-z]{2}(?:-[a-z]{2})?)\.mdx$/);
  if (suffixM) return suffixM[1];

  return null;
}

export default {
  name: 'check-duplicate-slugs',
  description: 'Detecta posts com o mesmo slug dentro do mesmo locale',
  severity: 'warn',
  when: ['manual'],

  async run({ log, paths }) {
    const warnings = [];
    const openQuestions = [];

    // Diretório de conteúdo
    const contentDir = nodePath.join(paths.root, 'app', 'src', 'content');
    let effectiveDir = contentDir;
    try {
      fsSync.accessSync(contentDir);
    } catch {
      effectiveDir = paths.content;
    }

    const files = await glob('**/*.mdx', { cwd: effectiveDir, ignore: IGNORE });

    // Mapa: "locale/slug" → [caminhos]
    const slugMap = new Map();

    for (const rel of files) {
      const absPath = nodePath.join(effectiveDir, rel);
      let content;
      try {
        content = fsSync.readFileSync(absPath, 'utf8');
      } catch {
        continue;
      }

      const filename = nodePath.basename(rel);
      const slug = extractSlug(content, filename);
      const locale = detectLocale(rel) ?? '_global';

      if (!slug) {
        openQuestions.push(`${rel}: não foi possível extrair slug`);
        continue;
      }

      const key = `${locale}/${slug}`;
      if (!slugMap.has(key)) {
        slugMap.set(key, []);
      }
      const displayPath = nodePath.relative(paths.root, absPath).replace(/\\/g, '/');
      slugMap.get(key).push(displayPath);
    }

    for (const [key, filePaths] of slugMap) {
      if (filePaths.length > 1) {
        const [locale, slug] = key.split('/');
        warnings.push(
          `slug '${slug}' (locale: ${locale}) duplicado em ${filePaths.length} arquivos: ` +
          filePaths.join(', ')
        );
      }
    }

    log.info(
      `${files.length} MDX verificado(s), ` +
      `${slugMap.size} slug(s) únicos(s) por locale, ` +
      `${warnings.length} duplicata(s) encontrada(s)`
    );

    if (warnings.length) {
      return {
        ok: false,
        message: `${warnings.length} slug(s) duplicado(s) dentro do mesmo locale`,
        fix_hint: 'Renomear os arquivos ou corrigir o campo slug para garantir unicidade por locale',
        details: [
          ...warnings,
          '',
          pickForContext('validacao', { mode: 'short' }),
        ],
        open_questions: openQuestions.length ? openQuestions : undefined,
      };
    }

    return {
      ok: true,
      open_questions: openQuestions.length ? openQuestions : undefined,
    };
  },
};
