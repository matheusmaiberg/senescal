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

const EXPECTED_ENVS = [
  'CLOUDFLARE_API_TOKEN',
  'CLOUDFLARE_ACCOUNT_ID',
  'COOLIFY_API_TOKEN',
  'COOLIFY_BASE_URL',
  'PB_URL',
  'DATABASE_URL',
];

function envPresent(key) {
  const value = process.env[key];
  return typeof value === 'string' && value.length > 0;
}

export default {
  name: 'setup-check-env',
  description: 'Diagnostica .env, .env.example, config do projeto (.prismanage/config.json, com fallback legado) e variáveis de ambiente esperadas',
  severity: 'warn',
  when: ['manual'],

  async run(ctx) {
    const { paths } = ctx;

    const details = [];
    const problems = [];
    const hints = [];
    const ok = (m) => details.push(`✓ ${m}`);
    const bad = (m, hint) => { details.push(`✗ ${m}`); problems.push(m); if (hint) hints.push(hint); };

    const dotEnvPath = nodePath.join(paths.root, '.env');
    const dotEnvExamplePath = nodePath.join(paths.root, '.env.example');
    // Mesma ordem de resolução que lib/manage-config.mjs: canônico primeiro,
    // legado como fallback (aceito, mas sugere migração). Só é problema se nenhum existir.
    const canonicalConfigPath = nodePath.join(paths.root, '.prismanage', 'config.json');
    const legacyConfigPath = nodePath.join(paths.root, 'manage.config.json');

    if (existsSync(dotEnvPath)) ok('.env encontrado');
    else bad('.env não encontrado', 'crie um arquivo .env na raiz do projeto');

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
      if (envPresent(key)) present.push(key);
      else missing.push(key);
    }

    if (present.length > 0) ok(`variáveis presentes: ${present.join(', ')}`);
    if (missing.length > 0) {
      bad(`variáveis ausentes: ${missing.join(', ')}`, `defina ${missing.join(', ')} no .env ou no ambiente`);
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
