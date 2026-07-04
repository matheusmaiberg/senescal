/**
 * setup/check/env — Diagnostica arquivos de ambiente e variáveis esperadas.
 *
 * Comando: prismanage setup check env
 *
 * Read-only (só leitura de arquivos/env). severity: 'warn'.
 */

import { readFileSync, existsSync } from 'node:fs';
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
  description: 'Diagnostica .env, .env.example, manage.config.json e variáveis de ambiente esperadas',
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
    const manageConfigPath = nodePath.join(paths.root, 'manage.config.json');

    if (existsSync(dotEnvPath)) ok('.env encontrado');
    else bad('.env não encontrado', 'crie um arquivo .env na raiz do projeto');

    if (existsSync(dotEnvExamplePath)) ok('.env.example encontrado');
    else bad('.env.example não encontrado', 'crie um .env.example com as variáveis esperadas');

    if (existsSync(manageConfigPath)) ok('manage.config.json encontrado');
    else bad('manage.config.json não encontrado', 'crie o manage.config.json na raiz do projeto');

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
