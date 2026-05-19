/**
 * content/check/draft-access.mjs
 *
 * C4 — Detecta drafts acessíveis em dist/.
 *
 * Lê frontmatter de todos os MDX. Se `published: false`, verifica se
 * o slug desse post existe em dist/ como diretório ou arquivo HTML.
 * Se existir → erro (draft acessível no build).
 *
 * NOTA: os arquivos MDX do projeto usam JS export (`export const frontmatter = {...}`)
 * e tipicamente NÃO declaram `published`. Arquivos sem o campo são adicionados
 * a open_questions para revisão manual — não são tratados como erro.
 *
 * severity: 'error'
 * when: ['post-build']
 */

import fsSync from 'node:fs';
import nodePath from 'node:path';
import { glob } from '#lib/fs';
import { pickForContext } from '#lib/elicitation';

const IGNORE = ['node_modules/**', '.git/**', '**/node_modules/**'];

/**
 * Parser mínimo de frontmatter JS-export e YAML.
 * Retorna { published, slug } ou null se não encontrado.
 */
function parseFrontmatterMinimal(content, filename) {
  const data = {};

  // JS export
  const jsMatch = content.match(/export\s+const\s+frontmatter\s*=\s*\{([\s\S]*?)\};/m);
  if (jsMatch) {
    const block = jsMatch[1];
    const pub = block.match(/published\s*:\s*(true|false)/);
    const slugM = block.match(/slug\s*:\s*['"]([^'"]+)['"]/);
    if (pub) data.published = pub[1] === 'true';
    if (slugM) data.slug = slugM[1];
    if (!data.slug && filename) {
      data.slug = nodePath.basename(filename, nodePath.extname(filename));
    }
    return { ...data, format: 'js' };
  }

  // YAML
  const yamlMatch = content.match(/^---\r?\n([\s\S]*?)\r?\n---/m);
  if (yamlMatch) {
    const lines = yamlMatch[1].split(/\r?\n/);
    for (const line of lines) {
      const kv = line.match(/^(published|slug)\s*:\s*(.+)$/);
      if (kv) {
        const key = kv[1];
        const val = kv[2].trim().replace(/^['"]|['"]$/g, '');
        if (key === 'published') data.published = val === 'true';
        if (key === 'slug') data.slug = val;
      }
    }
    if (!data.slug && filename) {
      data.slug = nodePath.basename(filename, nodePath.extname(filename));
    }
    return { ...data, format: 'yaml' };
  }

  if (filename) {
    data.slug = nodePath.basename(filename, nodePath.extname(filename));
  }
  return { ...data, format: 'unknown' };
}

/**
 * Verifica se um slug aparece em dist/ como diretório ou arquivo HTML.
 * @param {string} distDir
 * @param {string} slug
 * @returns {boolean}
 */
function slugExistsInDist(distDir, slug) {
  // dist/<slug>/index.html
  const dirIndex = nodePath.join(distDir, slug, 'index.html');
  if (fsSync.existsSync(dirIndex)) return true;

  // dist/<slug>.html
  const htmlFile = nodePath.join(distDir, `${slug}.html`);
  if (fsSync.existsSync(htmlFile)) return true;

  // dist/<slug>/ (diretório, sem index.html)
  const dir = nodePath.join(distDir, slug);
  try {
    fsSync.accessSync(dir);
    return true;
  } catch {
    return false;
  }
}

export default {
  name: 'check-draft-access',
  description: 'Verifica se posts com published:false estão acessíveis em dist/',
  severity: 'error',
  when: ['post-build'],

  async run({ log, paths }) {
    const errors = [];
    const openQuestions = [];

    // Verifica se dist/ existe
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

    // Diretório de conteúdo
    const contentDir = nodePath.join(paths.root, 'app', 'src', 'content');
    let effectiveDir = contentDir;
    try {
      fsSync.accessSync(contentDir);
    } catch {
      effectiveDir = paths.content;
    }

    const files = await glob('**/*.mdx', { cwd: effectiveDir, ignore: IGNORE });

    let withoutPublishedField = 0;

    for (const rel of files) {
      const absPath = nodePath.join(effectiveDir, rel);
      let content;
      try {
        content = fsSync.readFileSync(absPath, 'utf8');
      } catch {
        continue;
      }

      const filename = nodePath.basename(rel);
      const fm = parseFrontmatterMinimal(content, filename);

      // Sem campo 'published' → não é draft explícito, só conta
      if (fm.published === undefined) {
        withoutPublishedField++;
        continue;
      }

      // Só verifica drafts explícitos (published: false)
      if (fm.published !== false) continue;

      const slug = fm.slug;
      if (!slug) continue;

      if (slugExistsInDist(paths.dist, slug)) {
        const displayPath = nodePath.relative(paths.root, absPath).replace(/\\/g, '/');
        errors.push(
          `${displayPath}: draft (published:false) mas slug '${slug}' existe em dist/`
        );
        log.warn(`Draft acessível: ${slug}`);
      }
    }

    if (withoutPublishedField > 0) {
      openQuestions.push(
        `${withoutPublishedField} arquivo(s) MDX sem campo 'published' declarado. ` +
        `O projeto usa JS export sem 'published' — estes não são tratados como draft. ` +
        `Verificar se 'published' precisa ser adicionado ao frontmatter.`
      );
    }

    log.info(`${files.length} MDX verificado(s), ${errors.length} draft(s) acessível(is) em dist/`);

    if (errors.length) {
      return {
        ok: false,
        message: `${errors.length} draft(s) acessível(is) em dist/`,
        fix_hint: "Remover o slug de dist/ ou marcar o post como 'published: true' se pronto para publicação",
        details: [
          ...errors,
          '',
          pickForContext('risco', { mode: 'short' }),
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
