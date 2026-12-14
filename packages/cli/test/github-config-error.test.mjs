/**
 * Testes de github/lib/config.mjs lançando ConfigError (#62 / TG-03).
 *
 * Cobre:
 *   - requireConfig / requireRepo lançam ConfigError (instanceof ConfigError
 *     e instanceof Error) com a mensagem EXATA anterior + fixHint acionável.
 *   - Com valor presente, retornam o valor (não lançam).
 *   - assertRepoConfigured via subprocesso: REPO_OWNER/REPO_NAME são lidos
 *     no import-time do módulo, então o cenário sem owner/name só é
 *     exercitável num processo filho com GITHUB_REPO_OWNER='' e
 *     GITHUB_REPO_NAME='' (env '' vence o config por precedência `env ?? config`
 *     — '' não é nullish).
 *
 * Nota de nomenclatura: o requireConfig DESTE módulo (github/lib/config.mjs,
 * assinatura (key, value)) NÃO é o requireConfig de lib/errors (path, obj).
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import nodePath from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { requireConfig, requireRepo } from '../src/github/lib/config.mjs';
import { ConfigError } from '../src/lib/errors.mjs';

const FIX_HINT = 'senescal setup check github';

// ── requireConfig ────────────────────────────────────────────────────────────

test('github-config-error: requireConfig ausente lança ConfigError com mensagem exata + fixHint', () => {
  assert.throws(
    () => requireConfig('number', undefined),
    (err) => {
      assert.ok(err instanceof ConfigError, 'deve ser instanceof ConfigError');
      assert.ok(err instanceof Error, 'deve ser instanceof Error');
      assert.equal(
        err.message,
        'Configuracao GitHub ausente em .senescal/config.json: githubProject.number. Rode: senescal setup check github',
      );
      assert.equal(err.fixHint, FIX_HINT);
      return true;
    },
  );
});

test('github-config-error: requireConfig com valor presente retorna o valor', () => {
  assert.equal(requireConfig('number', 3), 3);
});

// ── requireRepo ──────────────────────────────────────────────────────────────

test('github-config-error: requireRepo vazio lança ConfigError com mensagem exata + fixHint', () => {
  assert.throws(
    () => requireRepo('owner', ''),
    (err) => {
      assert.ok(err instanceof ConfigError, 'deve ser instanceof ConfigError');
      assert.ok(err instanceof Error, 'deve ser instanceof Error');
      assert.equal(
        err.message,
        'Configuracao GitHub ausente em .senescal/config.json: repo.owner. Rode: senescal setup check github',
      );
      assert.equal(err.fixHint, FIX_HINT);
      return true;
    },
  );
});

test('github-config-error: requireRepo com valor presente retorna o valor', () => {
  assert.equal(requireRepo('name', 'senescal'), 'senescal');
});

// ── assertRepoConfigured (subprocesso) ───────────────────────────────────────
// REPO_OWNER/REPO_NAME são constantes lidas no import-time; mudar o env do
// processo atual não as afeta. Por isso o cenário é exercitado num filho:
// GITHUB_REPO_OWNER='' / GITHUB_REPO_NAME='' no env do filho vencem o config
// (precedência `process.env.X ?? config` — '' não é nullish), então
// assertRepoConfigured() deve lançar ConfigError com repo.owner na mensagem.

test('github-config-error: assertRepoConfigured sem owner/name lança ConfigError via subprocesso (env vazia)', () => {
  const testDir = nodePath.dirname(fileURLToPath(import.meta.url));
  const cliRoot = nodePath.resolve(testDir, '..');
  const configUrl = pathToFileURL(nodePath.join(cliRoot, 'src', 'github', 'lib', 'config.mjs')).href;
  const errorsUrl = pathToFileURL(nodePath.join(cliRoot, 'src', 'lib', 'errors.mjs')).href;

  const script = [
    `import { assertRepoConfigured } from ${JSON.stringify(configUrl)};`,
    `import { ConfigError } from ${JSON.stringify(errorsUrl)};`,
    'try {',
    '  assertRepoConfigured();',
    "  console.log('NO_THROW');",
    '} catch (err) {',
    "  console.error(err instanceof ConfigError ? 'ConfigError' : String(err && err.constructor && err.constructor.name));",
    "  console.error(err instanceof Error ? 'Error' : 'NOT_ERROR');",
    '  console.error(err && err.message ? err.message : String(err));',
    '  console.error(err && err.fixHint ? err.fixHint : "");',
    '  process.exitCode = 1;',
    '}',
  ].join('\n');

  const result = spawnSync(process.execPath, ['--input-type=module', '-e', script], {
    encoding: 'utf-8',
    cwd: cliRoot,
    env: {
      ...process.env,
      GITHUB_REPO_OWNER: '',
      GITHUB_REPO_NAME: '',
    },
  });

  const output = `${result.stdout ?? ''}\n${result.stderr ?? ''}`;
  assert.notEqual(result.status, 0, `subprocesso deveria sair lançando (status=${result.status}); saída:\n${output}`);
  assert.ok(output.includes('ConfigError'), `subprocesso deveria lançar ConfigError; saída:\n${output}`);
  assert.ok(!output.includes('NO_THROW'), `assertRepoConfigured não deveria passar sem owner/name; saída:\n${output}`);
  assert.ok(output.includes('repo.owner'), `mensagem deveria conter repo.owner; saída:\n${output}`);
  assert.equal(
    output.includes('Configuracao GitHub ausente em .senescal/config.json: repo.owner. Rode: senescal setup check github'),
    true,
    `mensagem exata de repo.owner ausente; saída:\n${output}`,
  );
});
