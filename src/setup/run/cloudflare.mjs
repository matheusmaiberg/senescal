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

import { readFileSync } from 'node:fs';
import nodePath from 'node:path';
import * as TOML from 'smol-toml';
import { run, runOut } from '../../lib/run.mjs';

const WRANGLER_TIMEOUT = 60_000;

function findWrangler(cwd) {
  for (const program of ['wrangler', 'npx']) {
    try {
      const args = program === 'npx' ? ['--no-install', 'wrangler', '--version'] : ['--version'];
      const res = run(program, args, { cwd, timeout: WRANGLER_TIMEOUT });
      if (res.ok) return { program, hasPrefix: program === 'npx' };
    } catch { /* próximo */ }
  }
  return null;
}

function wranglerArgs(base, hasPrefix) {
  return hasPrefix ? ['--no-install', 'wrangler', ...base] : base;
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

    let config = null;
    try {
      const raw = readFileSync(nodePath.join(paths.app, 'wrangler.toml'), 'utf-8');
      config = TOML.parse(raw);
    } catch {
      return { ok: false, message: 'app/wrangler.toml não encontrado', steps };
    }
    const name = config?.name;
    const bucket = config?.r2_buckets?.[0]?.bucket_name;
    if (!name) return { ok: false, message: 'name não encontrado no wrangler.toml', steps };

    const wr = findWrangler(paths.app);
    if (!wr) return { ok: false, message: 'wrangler não encontrado', fix_hint: 'npm i -g wrangler', steps };
    try { runOut(wr.program, wranglerArgs(['whoami'], wr.hasPrefix), { cwd: paths.app, timeout: WRANGLER_TIMEOUT }); }
    catch {
      return { ok: false, message: 'wrangler não autenticado', fix_hint: 'wrangler login', steps };
    }

    // Pages project
    let hasProject = false;
    try {
      const list = runOut(wr.program, wranglerArgs(['pages', 'project', 'list'], wr.hasPrefix), { cwd: paths.app, timeout: WRANGLER_TIMEOUT });
      hasProject = list.includes(name);
    } catch { /* segue */ }
    if (hasProject) steps.push(`Pages project "${name}" já existe`);
    else if (dryRun) steps.push(`[dry-run] criaria Pages project "${name}"`);
    else {
      runOut(wr.program, wranglerArgs(['pages', 'project', 'create', name, '--production-branch', 'master'], wr.hasPrefix), { cwd: paths.app, timeout: WRANGLER_TIMEOUT });
      steps.push(`Pages project "${name}" criado`);
    }

    // R2 bucket
    if (bucket) {
      let hasBucket = false;
      try {
        const list = runOut(wr.program, wranglerArgs(['r2', 'bucket', 'list'], wr.hasPrefix), { cwd: paths.app, timeout: WRANGLER_TIMEOUT });
        hasBucket = list.includes(bucket);
      } catch { /* segue */ }
      if (hasBucket) steps.push(`R2 bucket "${bucket}" já existe`);
      else if (dryRun) steps.push(`[dry-run] criaria R2 bucket "${bucket}"`);
      else {
        runOut(wr.program, wranglerArgs(['r2', 'bucket', 'create', bucket], wr.hasPrefix), { cwd: paths.app, timeout: WRANGLER_TIMEOUT });
        steps.push(`R2 bucket "${bucket}" criado`);
      }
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
