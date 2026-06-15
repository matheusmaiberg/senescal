/**
 * build make robots — Gera dist/robots.txt
 *
 * Gera robots.txt permitindo crawlers comuns e listando bots de IA explicitamente.
 * Referência: scripts/src/factories/robots.mjs
 *
 * Comando: prismanage build make robots
 */

import nodePath from 'node:path';
import { writeText } from '#lib/fs';
import { generateRobotsTxt } from '../../factories/robots.mjs';
import { SITE, IA_BOTS } from '../../config/index.mjs';
import { APP_DIST, APP_PUBLIC } from '../../utils/paths.mjs';
import fsSync from 'node:fs';

// ─── helpers ─────────────────────────────────────────────────────────────────

function getOutDir() {
  return fsSync.existsSync(APP_DIST) ? APP_DIST : APP_PUBLIC;
}

// ─── plugin ──────────────────────────────────────────────────────────────────

export default {
  name: 'build-make-robots',

  description: 'Gera dist/robots.txt com allow para bots de IA',

  when: ['post-build', 'manual'],

  async run(ctx) {
    const { log } = ctx;

    const content = generateRobotsTxt({
      siteUrl: SITE.url,
      iaBots: IA_BOTS,
      disallow: ['/admin/'],
    });

    const outDir = getOutDir();
    const outPath = nodePath.join(outDir, 'robots.txt');
    const fileExists = fsSync.existsSync(outPath);

    await writeText(outPath, content);

    const resultType = fileExists ? 'overwritten' : 'created';
    log.success(`robots.txt ${resultType}: ${outPath}`);

    return {
      ok: true,
      result: resultType,
      path: outPath,
      message: `robots.txt ${resultType}`,
      details: [
        `Site: ${SITE.url}`,
        `Bots IA: ${IA_BOTS.length} entries`,
        `Diretório: ${outDir}`,
      ],
    };
  },
};
