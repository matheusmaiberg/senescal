/**
 * setup/check/env — Diagnostica arquivos de ambiente e variáveis esperadas.
 * A config do projeto é resolvida como em lib/manage-config.mjs:
 * .prismanage/config.json (canônico) → manage.config.json (legado, aceito com aviso).
 *
 * Comando: prismanage setup check env
 *
 * Read-only (só leitura de arquivos/env). severity: 'warn'.
 */

import { existsSync } from 'node:fs';
import nodePath from 'node:path';
import { formatEnvSource } from '../../lib/env-loader.mjs';

const EXPECTED_ENVS = [
  'CLOUDFLARE_API_TOKEN',
  'CLOUDFLARE_ACCOUNT_ID',
  'COOLIFY_API_TOKEN',
  'COOLIFY_BASE_URL',
  'PB_URL',
  'DATABASE_URL',
];

function envPresent(key, env = process.env) {
  const value = env[key];
  return typeof value === 'string' && value.length > 0;
}

function describeKey(key, envSources) {
  const present = envPresent(key);
  const source = formatEnvSource(envSources?.[key] ?? null);
  return { present, source };
}

export default {
  name: 'setup-check-env',
  description: 'Diagnostica .env, .env.example, config do projeto (.prismanage/config.json, com fallback legado) e variáveis de ambiente esperadas',
  severity: 'warn',
  when: ['manual'],

  async run(ctx) {
    const { paths, envSources, envFiles } = ctx;

    const details = [];
    const problems = [];
    const hints = [];
    const ok = (m) => details.push(`✓ ${m}`);
    const bad = (m, hint) => { details.push(`✗ ${m}`); problems.push(m); if (hint) hints.push(hint); };

    const dotEnvPath = nodePath.join(paths.root, '.env');
    const dotEnvExamplePath = nodePath.join(paths.root, '.env.example');
    const cliGlobalEnvPath = envFiles?.cliGlobal;
    // Mesma ordem de resolução que lib/manage-config.mjs: canônico primeiro,
    // legado como fallback (aceito, mas sugere migração). Só é problema se nenhum existir.
    const canonicalConfigPath = nodePath.join(paths.root, '.prismanage', 'config.json');
    const legacyConfigPath = nodePath.join(paths.root, 'manage.config.json');

    if (existsSync(dotEnvPath)) ok('.env do projeto encontrado');
    else ok('.env do projeto não encontrado');

    if (cliGlobalEnvPath) ok(`.env global do prismanage encontrado (${cliGlobalEnvPath})`);
    else ok('.env global do prismanage não encontrado');

    if (existsSync(dotEnvExamplePath)) ok('.env.example encontrado');
    else bad('.env.example não encontrado', 'crie um .env.example com as variáveis esperadas');

    if (existsSync(canonicalConfigPath)) {
      ok('.prismanage/config.json encontrado');
    } else if (existsSync(legacyConfigPath)) {
      ok('manage.config.json encontrado (legado) — rode: prismanage setup run migrate-config');
    } else {
      bad(
        'config do projeto não encontrada (.prismanage/config.json)',
        'rode: prismanage setup run migrate-config, ou crie .prismanage/config.json',
      );
    }

    const present = [];
    const missing = [];
    for (const key of EXPECTED_ENVS) {
      const { present: isPresent, source } = describeKey(key, envSources);
      if (isPresent) present.push(`${key} (${source})`);
      else missing.push(key);
    }

    if (present.length > 0) ok(`variáveis presentes: ${present.join(', ')}`);
    if (missing.length > 0) {
      bad(`variáveis ausentes: ${missing.join(', ')}`, `defina ${missing.join(', ')} no .env global do prismanage, no .env do projeto ou no ambiente`);
    }

    return {
      ok: problems.length === 0,
      message: problems.length === 0
        ? 'Ambiente ok'
        : `${problems.length} pendência(s) no ambiente`,
      fix_hint: hints[0] ?? null,
      details,
      open_questions: [],
    };
  },
};
