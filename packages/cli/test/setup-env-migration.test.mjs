/**
 * Testes da migração de checks manuais de env para requireEnv (#64 / TG-05).
 *
 * Cobre (comportamento observável PRESERVADO — mensagens byte-idênticas):
 *   - coolify.mjs: base ausente retorna antes do token (ordem preservada);
 *     base presente + token ausente retorna o objeto exato atual.
 *   - sync-secrets.mjs (caminho (a) do playbook — via run(ctx) com fixture
 *     temp de config, SEM exportar os validators): fonte env com as 4 vars
 *     ausentes e fonte github com as 6 SECRET_KEYS ausentes retornam os
 *     objetos atuais com as strings exatas, sem rede.
 *
 * Por que subprocesso: coolify lê COOLIFY.baseUrl no import-time
 * (config/index.mjs), então o cenário só é exercitável num processo filho
 * com o env controlado antes do import. O env do filho é uma cópia de
 * process.env com chaves removidas/setadas (o processo pai não é mutado —
 * save/restore por construção) e SENESCAL_ROOT aponta para um tmpdir
 * fixture (vazio p/ coolify; com infra.coolify.projectName p/ sync-secrets,
 * lido por getInfraConfig antes da validação de env em run()).
 * Nenhum caso chega a fetch/rede: todos retornam nos checks de env.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import nodePath from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const testDir = nodePath.dirname(fileURLToPath(import.meta.url));
const CLI_ROOT = nodePath.resolve(testDir, '..');
const coolifyUrl = pathToFileURL(nodePath.join(CLI_ROOT, 'src', 'setup', 'run', 'coolify.mjs')).href;
const syncSecretsUrl = pathToFileURL(nodePath.join(CLI_ROOT, 'src', 'setup', 'run', 'sync-secrets.mjs')).href;

/** Cria um tmpdir fixture; com projeto quando `withProject` (config mínima). */
function makeTempRoot(withProject) {
  const root = fs.mkdtempSync(nodePath.join(os.tmpdir(), 'senescal-setup-env-'));
  if (withProject) {
    const dir = nodePath.join(root, '.senescal');
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(
      nodePath.join(dir, 'config.json'),
      JSON.stringify({ infra: { coolify: { projectName: 'fixture-projeto' } } }),
      'utf8',
    );
  }
  return root;
}

/**
 * Roda `script` num filho com env controlado: cópia de process.env menos
 * `remove`, mais `set`, e SENESCAL_ROOT=`root`. Retorna o JSON da última
 * linha do stdout.
 */
function runInSubprocess(script, { root, remove = [], set = {} }) {
  const env = { ...process.env, SENESCAL_ROOT: root };
  for (const key of remove) delete env[key];
  for (const [key, value] of Object.entries(set)) env[key] = value;

  const result = spawnSync(process.execPath, ['--input-type=module', '-e', script], {
    encoding: 'utf-8',
    cwd: CLI_ROOT,
    env,
  });
  const output = `${result.stdout ?? ''}\n${result.stderr ?? ''}`;
  assert.equal(result.status, 0, `subprocesso deveria sair 0 (status=${result.status}); saída:\n${output}`);
  const lines = (result.stdout ?? '').split(/\r?\n/).filter((line) => line.trim() !== '');
  assert.ok(lines.length > 0, `subprocesso deveria imprimir o resultado; saída:\n${output}`);
  return JSON.parse(lines[lines.length - 1]);
}

const LOG_STUB = "{ info() {}, warn() {}, error() {} }";

function coolifyScript() {
  return [
    `import plugin from ${JSON.stringify(coolifyUrl)};`,
    `const ctx = { args: { dryRun: true }, paths: { root: process.cwd() }, log: ${LOG_STUB} };`,
    'const result = await plugin.run(ctx);',
    'console.log(JSON.stringify(result));',
  ].join('\n');
}

function syncSecretsScript(flags) {
  return [
    `import plugin from ${JSON.stringify(syncSecretsUrl)};`,
    `const ctx = { args: { flags: ${JSON.stringify(flags)} }, paths: { root: process.cwd() }, log: ${LOG_STUB} };`,
    'const result = await plugin.run(ctx);',
    'console.log(JSON.stringify(result));',
  ].join('\n');
}

// ── coolify ──────────────────────────────────────────────────────────────────

test('coolify: base e token ausentes retorna o erro de base primeiro (ordem preservada)', () => {
  const root = makeTempRoot(false);
  try {
    const result = runInSubprocess(coolifyScript(), {
      root,
      remove: ['COOLIFY_BASE_URL', 'COOLIFY_API_TOKEN'],
    });
    assert.deepEqual(result, {
      ok: false,
      message: 'COOLIFY_BASE_URL não configurado',
      fix_hint: 'defina COOLIFY_BASE_URL no .env ou infra.coolify.baseUrl no .senescal/config.json',
      steps: [],
    });
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('coolify: base presente e token ausente retorna o objeto exato atual', () => {
  const root = makeTempRoot(false);
  try {
    const result = runInSubprocess(coolifyScript(), {
      root,
      remove: ['COOLIFY_API_TOKEN'],
      set: { COOLIFY_BASE_URL: 'https://example.invalid' },
    });
    assert.deepEqual(result, {
      ok: false,
      message: 'COOLIFY_API_TOKEN ausente',
      fix_hint: 'defina COOLIFY_API_TOKEN no .env',
      steps: [],
    });
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// ── sync-secrets (caminho a: run(ctx) com fixture temp) ─────────────────────

test('sync-secrets (fonte env): 4 vars ausentes retorna mensagem e details exatos, sem rede', () => {
  const root = makeTempRoot(true);
  try {
    const result = runInSubprocess(syncSecretsScript({}), {
      root,
      remove: ['COOLIFY_BASE_URL', 'COOLIFY_API_TOKEN', 'CLOUDFLARE_API_TOKEN', 'CLOUDFLARE_ACCOUNT_ID'],
    });
    assert.deepEqual(result, {
      ok: false,
      message: 'Variáveis de ambiente obrigatórias ausentes',
      fix_hint: 'preencha COOLIFY_BASE_URL, COOLIFY_API_TOKEN, CLOUDFLARE_API_TOKEN e CLOUDFLARE_ACCOUNT_ID no .env',
      details: [
        'COOLIFY_BASE_URL não definido',
        'COOLIFY_API_TOKEN não definido',
        'CLOUDFLARE_API_TOKEN não definido',
        'CLOUDFLARE_ACCOUNT_ID não definido',
      ],
    });
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('sync-secrets (fonte github): 6 secrets ausentes retorna mensagem e details exatos, sem rede', () => {
  const root = makeTempRoot(true);
  try {
    const result = runInSubprocess(syncSecretsScript({ from: 'github' }), {
      root,
      remove: [
        'CLOUDFLARE_API_TOKEN',
        'CLOUDFLARE_ACCOUNT_ID',
        'COOLIFY_API_TOKEN',
        'COOLIFY_BASE_URL',
        'PB_URL',
        'DATABASE_URL',
      ],
    });
    assert.deepEqual(result, {
      ok: false,
      message: 'Secrets do GitHub ausentes',
      details: [
        'CLOUDFLARE_API_TOKEN não definido',
        'CLOUDFLARE_ACCOUNT_ID não definido',
        'COOLIFY_API_TOKEN não definido',
        'COOLIFY_BASE_URL não definido',
        'PB_URL não definido',
        'DATABASE_URL não definido',
      ],
    });
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
