/**
 * functions/check/structure.mjs
 *
 * Valida a organização das Cloudflare Pages Functions (padrão pós-reorg):
 *   1. Nenhum .ts solto na RAIZ de app/functions/api/ — rotas vivem em subpastas
 *      por domínio (admin/, booking/, payment/, lead/, cron/) e helpers em _lib/.
 *   2. Todo .ts que VIRA ROTA (fora de uma pasta `_`-prefixada) deve exportar um
 *      handler onRequest* — senão é código compartilhado mal colocado (mover p/ _lib/).
 *
 * No Cloudflare Pages o CAMINHO do arquivo = a rota pública; pastas `_`-prefixadas
 * (ex.: _lib/) NÃO viram rota. Este check trava regressão da reorganização.
 *
 * Comando: prismanage functions check structure
 * severity: 'warn' — educa, não bloqueia.
 */

import fsPromises from 'node:fs/promises';
import nodePath from 'node:path';

const ROUTE_HANDLER_RE = /export\s+(?:async\s+)?(?:function|const)\s+onRequest|export\s*\{[^}]*\bonRequest/;

function inPrivateFolder(relParts) {
  // qualquer segmento de pasta começando com `_` (ex.: _lib) → não é rota
  return relParts.slice(0, -1).some((seg) => seg.startsWith('_'));
}

export default {
  name: 'check-functions-structure',
  description: 'Valida organização das Pages Functions (rotas em pastas por domínio; helpers em _lib/; rota exporta onRequest)',
  severity: 'warn',
  when: ['manual', 'pre-commit'],

  async run({ log, paths }) {
    const fnDir = nodePath.join(paths.root, 'app', 'functions');
    const errors = [];

    // 1. Nenhum .ts solto na raiz de api/
    const apiDir = nodePath.join(fnDir, 'api');
    try {
      const apiEntries = await fsPromises.readdir(apiDir, { withFileTypes: true });
      for (const e of apiEntries) {
        if (e.isFile() && e.name.endsWith('.ts')) {
          errors.push(
            `app/functions/api/${e.name}: arquivo solto na raiz de api/ — mova p/ subpasta de domínio ou _lib/`,
          );
        }
      }
    } catch {
      log.warn('app/functions/api não encontrado');
    }

    // 2. Toda rota (.ts fora de pasta `_`) deve exportar onRequest*
    async function walk(dir) {
      let ents;
      try {
        ents = await fsPromises.readdir(dir, { withFileTypes: true });
      } catch {
        return;
      }
      for (const e of ents) {
        const full = nodePath.join(dir, e.name);
        if (e.isDirectory()) {
          await walk(full);
          continue;
        }
        if (!e.isFile() || !e.name.endsWith('.ts')) continue;
        const rel = nodePath.relative(fnDir, full).replace(/\\/g, '/');
        const parts = rel.split('/');
        if (inPrivateFolder(parts)) continue; // helper em _lib/ etc. — não é rota
        let content = '';
        try {
          content = await fsPromises.readFile(full, 'utf8');
        } catch {
          continue;
        }
        if (!ROUTE_HANDLER_RE.test(content)) {
          errors.push(
            `app/functions/${rel}: rota sem export onRequest* — se é código compartilhado, mova p/ _lib/`,
          );
        }
      }
    }
    await walk(fnDir);

    log.info(`${errors.length} problema(s) de estrutura.`);

    return {
      ok: errors.length === 0,
      message:
        errors.length === 0
          ? 'Estrutura das Functions OK (rotas em pastas; helpers em _lib/)'
          : `${errors.length} problema(s) na estrutura das Functions`,
      fix_hint:
        errors.length === 0
          ? null
          : 'Rotas vivem em app/functions/<dominio>/...; código compartilhado em app/functions/api/_lib/. Toda rota exporta onRequest*.',
      details: errors,
      open_questions: [],
    };
  },
};
