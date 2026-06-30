/**
 * build run indexnow — Submete as URLs ao IndexNow (indexação rápida Bing/Yandex).
 *
 * Comando: prismanage build run indexnow [--dry-run]
 *
 * Domínio-agnóstico: lê as URLs do sitemap canônico (dist/sitemap.xml, gerado
 * pelo build do app) e usa host/baseUrl do config (SITE.url). A key vem de
 * INDEXNOW_KEY (env) e precisa estar hospedada em <SITE.url>/<key>.txt.
 * Substitui o antigo scripts/app/indexnow-submit.cjs (vemprailhadomel + rotas
 * de turismo hardcoded). --dry-run não submete.
 */

import { readFileSync, existsSync } from 'node:fs';
import nodePath from 'node:path';
import { SITE } from '../../config/index.mjs';

const INDEXNOW_ENDPOINT = 'https://api.indexnow.org/IndexNow';

function parseSitemapUrls(xml) {
  return [...xml.matchAll(/<loc>\s*([^<\s]+)\s*<\/loc>/g)].map((m) => m[1].trim());
}

async function submit(payload, timeoutMs = 20000) {
  const ac = new AbortController();
  const t = setTimeout(() => ac.abort(), timeoutMs);
  try {
    const res = await fetch(INDEXNOW_ENDPOINT, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json; charset=utf-8' },
      body: JSON.stringify(payload),
      signal: ac.signal,
    });
    return { ok: res.ok, status: res.status };
  } catch (e) {
    return { ok: false, error: e.name === 'AbortError' ? 'timeout' : e.message };
  } finally {
    clearTimeout(t);
  }
}

export default {
  name: 'build-run-indexnow',
  description: 'Submete as URLs do sitemap ao IndexNow (host/key do config + env)',
  when: ['manual', 'post-deploy'],
  supports_dry_run: true,

  async run(ctx) {
    const { log, paths, args } = ctx;
    const { dryRun } = args;

    const baseUrl = (SITE.url || '').replace(/\/$/, '');
    let host;
    try { host = new URL(baseUrl).hostname; } catch {
      return { ok: false, message: `SITE.url inválida: "${baseUrl}"`, steps: [] };
    }

    // URLs vêm do sitemap canônico (gerado pelo build do app).
    const candidates = [
      nodePath.join(paths.app, 'dist', 'sitemap.xml'),
      nodePath.join(paths.app, 'public', 'sitemap.xml'),
    ];
    const sitemapPath = candidates.find((p) => existsSync(p));
    if (!sitemapPath) {
      return { ok: false, message: 'sitemap.xml não encontrado', fix_hint: 'rode o build (gera dist/sitemap.xml) antes', steps: [] };
    }

    const urls = parseSitemapUrls(readFileSync(sitemapPath, 'utf-8'));
    if (urls.length === 0) {
      return { ok: false, message: 'sitemap sem <loc> URLs', steps: [] };
    }

    const key = process.env.INDEXNOW_KEY || '';
    if (!key) {
      return {
        ok: false,
        message: 'INDEXNOW_KEY ausente',
        fix_hint: `gere uma key, hospede em ${baseUrl}/<key>.txt e defina INDEXNOW_KEY`,
        details: [`${urls.length} URL(s) prontas no sitemap`],
        steps: [],
      };
    }

    if (dryRun) {
      log.warn(`[dry-run] submeteria ${urls.length} URL(s) ao IndexNow (host ${host})`);
      return { ok: true, dry_run: true, message: `[dry-run] ${urls.length} URL(s)`, details: urls.slice(0, 5) };
    }

    // IndexNow aceita até 10.000 URLs por request.
    const keyLocation = `${baseUrl}/${key}.txt`;
    const batches = [];
    for (let i = 0; i < urls.length; i += 10000) batches.push(urls.slice(i, i + 10000));

    const steps = [];
    for (let i = 0; i < batches.length; i++) {
      const r = await submit({ host, key, keyLocation, urlList: batches[i] });
      steps.push({ batch: i + 1, count: batches[i].length, ok: r.ok, status: r.status ?? r.error });
      if (!r.ok && r.status !== 202) {
        return { ok: false, message: `IndexNow falhou no lote ${i + 1} (${r.status ?? r.error})`, steps };
      }
    }

    return { ok: true, dry_run: false, message: `${urls.length} URL(s) submetidas ao IndexNow (host ${host})`, steps };
  },
};
