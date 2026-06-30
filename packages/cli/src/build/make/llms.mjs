/**
 * build make llms — Gera public/llms.txt e public/llms-full.txt
 *
 * Lê os posts publicados do blog e gera arquivos para consumo por LLMs.
 * (As entidades de turismo saíram — a pousada não tem esse catálogo de
 * praias/trilhas; o conteúdo é o blog.)
 * Ref: scripts/src/factories/llms.mjs
 *
 * Comando: prismanage build make llms
 */

import nodePath from 'node:path';
import { writeText } from '#lib/fs';
import { generateLLMsTxt, generateLLMsFullTxt } from '../../factories/llms.mjs';
import { SITE } from '../../config/index.mjs';
import { APP_DIST, APP_PUBLIC, APP_BLOG } from '../../utils/paths.mjs';
import fsSync from 'node:fs';

// ─── helpers ─────────────────────────────────────────────────────────────────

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
  description: 'Gera public/llms.txt e public/llms-full.txt (blog) para consumo por LLMs',
  when: ['post-build', 'manual'],

  async run(ctx) {
    const { log } = ctx;

    const entities = []; // pousada não tem catálogo de entidades de turismo
    const blogPosts = getBlogPosts();
    log.info(`${blogPosts.length} post(s) publicado(s)`);

    const llmsTxt = generateLLMsTxt({ entities, blogPosts, site: SITE });
    const llmsFullTxt = generateLLMsFullTxt({ entities, blogPosts, site: SITE });

    const outDir = getOutDir();
    const llmsPath = nodePath.join(outDir, 'llms.txt');
    const llmsFullPath = nodePath.join(outDir, 'llms-full.txt');
    const llmsExists = fsSync.existsSync(llmsPath);

    await writeText(llmsPath, llmsTxt);
    await writeText(llmsFullPath, llmsFullTxt);

    log.success(`llms.txt ${llmsExists ? 'sobrescrito' : 'criado'} (${llmsTxt.length} chars)`);

    return {
      ok: true,
      result: llmsExists ? 'overwritten' : 'created',
      path: outDir,
      message: `llms.txt e llms-full.txt ${llmsExists ? 'sobrescritos' : 'criados'}`,
      details: [
        `llms.txt: ${llmsTxt.length} chars`,
        `llms-full.txt: ${llmsFullTxt.length} chars`,
        `Posts: ${blogPosts.length}`,
        `Diretório: ${outDir}`,
      ],
    };
  },
};
