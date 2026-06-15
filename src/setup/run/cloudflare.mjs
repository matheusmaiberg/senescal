/**
 * setup/run/cloudflare — Provisiona o Cloudflare Pages a partir do wrangler.toml.
 *
 * Comando: prismanage setup run cloudflare [--dry-run]
 *
 * Cria (se faltarem) o Pages project e o R2 bucket declarados no app/wrangler.toml.
 * Requer wrangler autenticado. --dry-run só reporta o plano.
 *
 * Nota: o binding KV (ORDERS_KV) e as vars são aplicados no DEPLOY via
 * wrangler.toml; criar o namespace KV gera um id novo que precisa ser colado
 * no toml — por isso fica como passo manual sinalizado.
 */

import { execSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import nodePath from 'node:path';

function sh(cmd, cwd) {
  return execSync(cmd, { encoding: 'utf-8', cwd, stdio: ['pipe', 'pipe', 'pipe'], timeout: 60000 }).trim();
}

export default {
  name: 'setup-run-cloudflare',
  description: 'Provisiona o Cloudflare Pages (project, R2) a partir do wrangler.toml',
  when: ['manual'],
  supports_dry_run: true,

  async run(ctx) {
    const { log, paths, args } = ctx;
    const { dryRun } = args;
    const steps = [];

    let toml = '';
    try {
      toml = readFileSync(nodePath.join(paths.app, 'wrangler.toml'), 'utf-8');
    } catch {
      return { ok: false, message: 'app/wrangler.toml não encontrado', steps };
    }
    const name = toml.match(/^\s*name\s*=\s*"([^"]+)"/m)?.[1];
    const bucket = toml.match(/bucket_name\s*=\s*"([^"]+)"/)?.[1];
    if (!name) return { ok: false, message: 'name não encontrado no wrangler.toml', steps };

    let wr = null;
    for (const c of ['wrangler', 'npx --no-install wrangler']) {
      try { sh(`${c} --version`, paths.app); wr = c; break; } catch { /* próximo */ }
    }
    if (!wr) return { ok: false, message: 'wrangler não encontrado', fix_hint: 'npm i -g wrangler', steps };
    try { sh(`${wr} whoami`, paths.app); } catch {
      return { ok: false, message: 'wrangler não autenticado', fix_hint: 'wrangler login', steps };
    }

    // Pages project
    let hasProject = false;
    try { hasProject = sh(`${wr} pages project list`, paths.app).includes(name); } catch { /* segue */ }
    if (hasProject) steps.push(`Pages project "${name}" já existe`);
    else if (dryRun) steps.push(`[dry-run] criaria Pages project "${name}"`);
    else { sh(`${wr} pages project create ${name} --production-branch master`, paths.app); steps.push(`Pages project "${name}" criado`); }

    // R2 bucket
    if (bucket) {
      let hasBucket = false;
      try { hasBucket = sh(`${wr} r2 bucket list`, paths.app).includes(bucket); } catch { /* segue */ }
      if (hasBucket) steps.push(`R2 bucket "${bucket}" já existe`);
      else if (dryRun) steps.push(`[dry-run] criaria R2 bucket "${bucket}"`);
      else { sh(`${wr} r2 bucket create ${bucket}`, paths.app); steps.push(`R2 bucket "${bucket}" criado`); }
    }

    steps.push('⚠ KV (ORDERS_KV), vars e secrets: aplicados no deploy via wrangler.toml/dashboard — criar namespace KV gera id novo p/ colar no toml');

    return {
      ok: true,
      dry_run: dryRun,
      message: dryRun ? `Plano Cloudflare pronto (${name})` : `Cloudflare provisionado (${name})`,
      details: steps,
      steps,
    };
  },
};
