/**
 * build make llms — Gera public/llms.txt e public/llms-full.txt
 *
 * Lê entidades e posts publicados, gera arquivos para consumo por LLMs.
 * Referências:
 *   - scripts/src/factories/llms.mjs
 *   - scripts/app/build/llms-factory.mjs
 *
 * Comando: prismanage build make llms
 */

import nodePath from 'node:path';
import { writeText } from '#lib/fs';
import { generateLLMsTxt, generateLLMsFullTxt } from '../../factories/llms.mjs';
import { SITE, CATEGORIES } from '../../config/index.mjs';
import { APP_DATA, APP_DIST, APP_PUBLIC, APP_BLOG } from '../../utils/paths.mjs';
import fsSync from 'node:fs';

// ─── helpers ─────────────────────────────────────────────────────────────────

function loadJsonSync(filePath) {
  try {
    return JSON.parse(fsSync.readFileSync(filePath, 'utf-8'));
  } catch {
    return [];
  }
}

function getAllEntities() {
  const all = [];
  for (const [cat, file] of Object.entries(CATEGORIES)) {
    const items = loadJsonSync(nodePath.join(APP_DATA, `${file}.json`));
    for (const item of items.filter((e) => e.status === 'published')) {
      all.push({ ...item, category: cat });
    }
  }
  return all;
}

function getBlogPosts() {
  if (!fsSync.existsSync(APP_BLOG)) return [];
  const ptDir = nodePath.join(APP_BLOG, 'pt');
  const dir = fsSync.existsSync(ptDir) ? ptDir : APP_BLOG;

  return fsSync
    .readdirSync(dir)
    .filter((f) => f.endsWith('.mdx'))
    .map((f) => {
      const slug = f.replace('.mdx', '');
      const content = fsSync.readFileSync(nodePath.join(dir, f), 'utf-8');

      // Extrai título do frontmatter JS (suporta valor na mesma linha ou na próxima)
      const titleMatch = content.match(/title:\s*\n?\s*['"`](.*?)['"`]/);
      const draftMatch = /draft:\s*true/.test(content);

      return {
        slug,
        title: titleMatch ? titleMatch[1].trim() : slug,
        content,
        status: draftMatch ? 'draft' : 'published',
      };
    })
    .filter((p) => p.status === 'published');
}

function getOutDir() {
  return fsSync.existsSync(APP_DIST) ? APP_DIST : APP_PUBLIC;
}

// ─── plugin ──────────────────────────────────────────────────────────────────

export default {
  name: 'build-make-llms',

  description: 'Gera public/llms.txt e public/llms-full.txt para consumo por LLMs',

  when: ['post-build', 'manual'],

  async run(ctx) {
    const { log } = ctx;

    const entities = getAllEntities();
    const blogPosts = getBlogPosts();

    log.info(`${entities.length} entidade(s) publicada(s)`);
    log.info(`${blogPosts.length} post(s) publicado(s)`);

    const llmsTxt = generateLLMsTxt({ entities, blogPosts, site: SITE });
    const llmsFullTxt = generateLLMsFullTxt({ entities, blogPosts, site: SITE });

    const outDir = getOutDir();
    const llmsPath = nodePath.join(outDir, 'llms.txt');
    const llmsFullPath = nodePath.join(outDir, 'llms-full.txt');

    const llmsExists = fsSync.existsSync(llmsPath);
    const llmsFullExists = fsSync.existsSync(llmsFullPath);

    await writeText(llmsPath, llmsTxt);
    await writeText(llmsFullPath, llmsFullTxt);

    log.success(`llms.txt ${llmsExists ? 'sobrescrito' : 'criado'} (${llmsTxt.length} chars)`);
    log.success(`llms-full.txt ${llmsFullExists ? 'sobrescrito' : 'criado'} (${llmsFullTxt.length} chars)`);

    const resultType = llmsExists ? 'overwritten' : 'created';

    return {
      ok: true,
      result: resultType,
      path: outDir,
      message: `llms.txt e llms-full.txt ${resultType === 'overwritten' ? 'sobrescritos' : 'criados'}`,
      details: [
        `llms.txt: ${llmsTxt.length} chars`,
        `llms-full.txt: ${llmsFullTxt.length} chars`,
        `Entidades: ${entities.length}`,
        `Posts: ${blogPosts.length}`,
        `Diretório: ${outDir}`,
      ],
    };
  },
};
