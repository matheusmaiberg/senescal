/**
 * setup/check/wrangler — Diagnostica o setup do Wrangler.
 *
 * Comando: prismanage setup check wrangler
 *
 * Read-only (só leitura de arquivo e wrangler whoami). severity: 'warn'.
 */

import nodePath from 'node:path';
import { runOut } from '../../lib/run.mjs';
import { findWranglerConfig, findWranglerBinary, wranglerArgs } from '../../lib/wrangler.mjs';

const WRANGLER_TIMEOUT = 60_000;

const CRITICAL_SECRETS = [
  'CLOUDFLARE_API_TOKEN',
  'CLOUDFLARE_ACCOUNT_ID',
  'COOLIFY_API_TOKEN',
  'COOLIFY_BASE_URL',
  'PB_URL',
  'DATABASE_URL',
];

const SECRET_PATTERNS = [
  /_TOKEN$/,
  /_SECRET$/,
  /_KEY$/,
  /PASSWORD$/,
  /DATABASE_URL$/,
  /_URL$/,
];

export default {
  name: 'setup-check-wrangler',
  description: 'Diagnostica wrangler (config, binário, auth, environments e secrets declarados)',
  severity: 'warn',
  when: ['manual'],

  async run(ctx) {
    const { paths } = ctx;

    const details = [];
    const problems = [];
    const hints = [];
    const ok = (m) => details.push(`✓ ${m}`);
    const bad = (m, hint) => { details.push(`✗ ${m}`); problems.push(m); if (hint) hints.push(hint); };
    const skip = (m) => details.push(`• ${m}`);

    const found = findWranglerConfig(paths);
    if (!found) {
      bad('wrangler.jsonc/wrangler.toml não encontrado', 'crie wrangler.jsonc ou wrangler.toml na raiz do projeto');
      return finalize();
    }
    ok(`config encontrado: ${nodePath.relative(paths.root, found.path)}`);

    const config = found.config;
    const environments = Object.keys(config.env ?? {});
    if (environments.length === 0) {
      skip('nenhum environment configurado (apenas config raiz)');
    } else {
      ok(`environments configurados: ${environments.join(', ')}`);
    }

    // Secrets sensíveis nunca devem ficar em vars do wrangler.jsonc — vão parar no repo.
    const envsToCheck = environments.length > 0 ? environments : ['(root)'];
    for (const envName of envsToCheck) {
      const vars = envName === '(root)'
        ? (config.vars ?? {})
        : (config.env[envName]?.vars ?? {});
      const declared = Object.keys(vars);
      const leaked = declared.filter((k) =>
        CRITICAL_SECRETS.includes(k) || SECRET_PATTERNS.some((p) => p.test(k))
      );
      if (leaked.length === 0) {
        ok(`${envName}: nenhum secret sensível exposto em vars`);
      } else {
        bad(`${envName}: secrets expostos em vars (não commitar): ${leaked.join(', ')}`, `remova de vars e use 'wrangler secret put ${leaked[0]} --env ${envName}'`);
      }
    }

    const wrangler = findWranglerBinary(paths.root);
    if (!wrangler) {
      bad('wrangler não encontrado', 'npm i -g wrangler (ou rode via npx com deps instaladas)');
      return finalize();
    }
    ok(`wrangler disponível (${wrangler.program}${wrangler.hasPrefix ? ' via npx' : ''})`);

    try {
      const who = runOut(wrangler.program, wranglerArgs(['whoami'], wrangler.hasPrefix), { cwd: paths.root, timeout: WRANGLER_TIMEOUT });
      const acc = who.match(/([a-f0-9]{32})/i)?.[1];
      if (acc) ok(`wrangler autenticado (account ${acc})`);
      else ok('wrangler autenticado');
    } catch {
      bad('wrangler não autenticado', 'wrangler login');
      return finalize();
    }

    // Verifica quais secrets críticos já estão configurados no Wrangler por environment.
    for (const envName of envsToCheck) {
      try {
        const list = runOut(
          wrangler.program,
          wranglerArgs(['secret', 'list', '--env', envName, '--format', 'json'], wrangler.hasPrefix),
          { cwd: paths.root, timeout: WRANGLER_TIMEOUT }
        );
        let configured = [];
        try {
          configured = JSON.parse(list).map((s) => s.name || s);
        } catch {
          configured = list.split('\n').filter(Boolean);
        }
        const missing = CRITICAL_SECRETS.filter((k) => !configured.includes(k));
        if (missing.length === 0) {
          ok(`${envName}: todos os secrets críticos configurados no Wrangler`);
        } else {
          bad(`${envName}: secrets não configurados no Wrangler: ${missing.join(', ')}`, `rode: prismanage setup run wrangler-coolify --env ${envName} --apply`);
        }
      } catch (e) {
        bad(`${envName}: não foi possível listar secrets do Wrangler`, e.message);
      }
    }

    return finalize();

    function finalize() {
      return {
        ok: problems.length === 0,
        message: problems.length === 0
          ? 'Setup Wrangler ok'
          : `${problems.length} pendência(s) no setup Wrangler`,
        fix_hint: hints[0] ?? null,
        details,
        open_questions: [],
      };
    }
  },
};
