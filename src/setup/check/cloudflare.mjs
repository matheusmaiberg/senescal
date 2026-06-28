/**
 * setup/check/cloudflare — Diagnostica o setup do Cloudflare Pages.
 *
 * Comando: prismanage setup check cloudflare
 *
 * Read-only (só I/O de diagnóstico). Compara o estado real (wrangler) com o
 * app/wrangler.toml. Sub-checagens independentes e expansíveis.
 * severity: 'error'.
 */

import { execSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import nodePath from 'node:path';

function sh(cmd, cwd) {
  return execSync(cmd, { encoding: 'utf-8', cwd, stdio: ['pipe', 'pipe', 'pipe'], timeout: 20000 }).trim();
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
    let toml = '';
    try {
      toml = readFileSync(nodePath.join(paths.app, 'wrangler.toml'), 'utf-8');
      ok('app/wrangler.toml encontrado');
    } catch {
      bad('app/wrangler.toml não encontrado', 'crie/migre o wrangler.toml');
    }
    const tomlVal = (re) => toml.match(re)?.[1];
    const expectedName = tomlVal(/^\s*name\s*=\s*"([^"]+)"/m);
    const expectedAccount = tomlVal(/Account ID:\s*([a-f0-9]{32})/i) || tomlVal(/account_id\s*=\s*"([^"]+)"/);
    const expectedKv = tomlVal(/id\s*=\s*"([a-f0-9]{32})"/);
    const expectedBucket = tomlVal(/bucket_name\s*=\s*"([^"]+)"/);

    // wrangler instalado?
    let wrangler = null;
    for (const cmd of ['wrangler', 'npx --no-install wrangler']) {
      try { sh(`${cmd} --version`, paths.app); wrangler = cmd; break; } catch { /* tenta próximo */ }
    }
    if (!wrangler) {
      bad('wrangler não encontrado', 'npm i -g wrangler (ou rode via app/ com deps instaladas)');
      return finalize();
    }
    ok(`wrangler disponível (${wrangler})`);

    // autenticado? account bate?
    try {
      const who = sh(`${wrangler} whoami`, paths.app);
      const acc = who.match(/([a-f0-9]{32})/i)?.[1];
      if (expectedAccount && acc && acc === expectedAccount) ok(`autenticado na account certa (${acc})`);
      else if (acc) bad(`account autenticada (${acc}) != wrangler.toml (${expectedAccount ?? '?'})`, 'wrangler login na conta Groufy');
      else ok('autenticado (account id não identificado no output)');
    } catch {
      bad('wrangler não autenticado', 'wrangler login');
      return finalize();
    }

    // Pages project existe? (compara nome exato, não substring)
    try {
      const list = sh(`${wrangler} pages project list`, paths.app);
      const lines = list.split('\n');
      const hasProject = expectedName && lines.some((line) => {
        // Tabela wrangler usa '│' como delimitador de colunas.
        const cols = line.split('│').map((c) => c.trim());
        return cols[1] === expectedName;
      });
      if (hasProject) ok(`Pages project "${expectedName}" existe`);
      else bad(`Pages project "${expectedName ?? '?'}" não encontrado`, 'prismanage setup run cloudflare');
    } catch {
      skip('Pages project: não foi possível listar (permissão/API)');
    }

    // Bindings esperados (informativo — expandir com listagem real)
    if (expectedKv) skip(`KV esperado (ORDERS_KV id ${expectedKv}) — validar com 'wrangler kv namespace list'`);
    if (expectedBucket) skip(`R2 esperado (bucket ${expectedBucket}) — validar com 'wrangler r2 bucket list'`);

    return finalize();

    function finalize() {
      return {
        ok: problems.length === 0,
        message: problems.length === 0 ? 'Setup Cloudflare ok' : `${problems.length} pendência(s) no setup Cloudflare`,
        fix_hint: hints[0] ?? null,
        details,
        open_questions: [],
      };
    }
  },
};
