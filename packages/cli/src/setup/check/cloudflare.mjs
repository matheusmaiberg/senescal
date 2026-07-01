/**
 * setup/check/cloudflare — Diagnostica o setup do Cloudflare Pages.
 *
 * Comando: prismanage setup check cloudflare
 *
 * Read-only (só I/O de diagnóstico). Compara o estado real (wrangler) com o
 * app/wrangler.toml. Sub-checagens independentes e expansíveis.
 * severity: 'error'.
 */

import { readFileSync } from 'node:fs';
import nodePath from 'node:path';
import * as TOML from 'smol-toml';
import { run, runOut } from '../../lib/run.mjs';

const WRANGLER_TIMEOUT = 60_000;

function findWranglerBinary(cwd) {
  for (const program of ['wrangler', 'npx']) {
    try {
      const args = program === 'npx' ? ['--no-install', 'wrangler', '--version'] : ['--version'];
      const res = run(program, args, { cwd, timeout: WRANGLER_TIMEOUT });
      if (res.ok) return { program, hasPrefix: program === 'npx' };
    } catch { /* tenta próximo */ }
  }
  return null;
}

function wranglerArgs(base, hasPrefix) {
  return hasPrefix ? ['--no-install', 'wrangler', ...base] : base;
}

export default {
  name: 'setup-check-cloudflare',
  description: 'Diagnostica o setup do Cloudflare Pages (wrangler auth, account, project, bindings)',
  severity: 'error',
  when: ['manual'],

  async run(ctx) {
    const { paths } = ctx;
    const details = [];
    const problems = [];
    const hints = [];
    const ok = (m) => details.push(`✓ ${m}`);
    const bad = (m, hint) => { details.push(`✗ ${m}`); problems.push(m); if (hint) hints.push(hint); };
    const skip = (m) => details.push(`• ${m}`);

    // Lê o wrangler.toml (fonte do esperado)
    let config = null;
    try {
      const raw = readFileSync(nodePath.join(paths.app, 'wrangler.toml'), 'utf-8');
      config = TOML.parse(raw);
      ok('app/wrangler.toml encontrado');
    } catch {
      bad('app/wrangler.toml não encontrado', 'crie/migre o wrangler.toml');
    }

    const expectedName = config?.name;
    const expectedAccount = config?.account_id;
    const expectedKv = config?.kv_namespaces?.[0]?.id;
    const expectedBucket = config?.r2_buckets?.[0]?.bucket_name;

    // wrangler instalado?
    const wrangler = findWranglerBinary(paths.app);
    if (!wrangler) {
      bad('wrangler não encontrado', 'npm i -g wrangler (ou rode via app/ com deps instaladas)');
      return finalize();
    }
    ok(`wrangler disponível (${wrangler.program}${wrangler.hasPrefix ? ' via npx' : ''})`);

    // autenticado? account bate?
    try {
      const who = runOut(wrangler.program, wranglerArgs(['whoami'], wrangler.hasPrefix), { cwd: paths.app, timeout: WRANGLER_TIMEOUT });
      const acc = who.match(/([a-f0-9]{32})/i)?.[1];
      if (expectedAccount && acc && acc === expectedAccount) ok(`autenticado na account certa (${acc})`);
      else if (acc) bad(`account autenticada (${acc}) != wrangler.toml (${expectedAccount ?? '?'})`, 'wrangler login na conta correta');
      else ok('autenticado (account id não identificado no output)');
    } catch {
      bad('wrangler não autenticado', 'wrangler login');
      return finalize();
    }

    // Pages project existe? (compara nome exato, nao substring)
    try {
      const list = runOut(wrangler.program, wranglerArgs(['pages', 'project', 'list'], wrangler.hasPrefix), { cwd: paths.app, timeout: WRANGLER_TIMEOUT });
      const lines = list.split('\n');
      const hasProject = expectedName && lines.some((line) => {
        // Tabela wrangler usa '|' como delimitador de colunas.
        const cols = line.split('|').map((c) => c.trim());
        return cols[1] === expectedName;
      });
      if (hasProject) ok(`Pages project "${expectedName}" existe`);
      else bad(`Pages project "${expectedName ?? '?'}" nao encontrado`, 'prismanage setup run cloudflare');
    } catch {
      skip('Pages project: nao foi possivel listar (permissao/API)');
    }

    // Bindings esperados (informativo — expandir com listagem real)
    if (expectedKv) skip(`KV esperado (ORDERS_KV id ${expectedKv}) — validar com 'wrangler kv namespace list'`);
    if (expectedBucket) skip(`R2 esperado (bucket ${expectedBucket}) — validar com 'wrangler r2 bucket list'`);

    return finalize();

    function finalize() {
      return {
        ok: problems.length === 0,
        message: problems.length === 0 ? 'Setup Cloudflare ok' : `${problems.length} pendencia(s) no setup Cloudflare`,
        fix_hint: hints[0] ?? null,
        details,
        open_questions: [],
      };
    }
  },
};
