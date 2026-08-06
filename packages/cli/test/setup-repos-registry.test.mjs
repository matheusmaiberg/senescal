/**
 * Testes do módulo `setup/lib/repos-registry.mjs` — registro global de repos
 * provisionados (~/.prismanage/repos.json).
 *
 * Fluxos cobertos:
 *   1. readReposRegistry: retorna estrutura vazia se arquivo não existe
 *   2. writeReposRegistry + readReposRegistry: round-trip
 *   3. registerRepo: upsert (cria + atualiza)
 *   4. listRegisteredRepos: lista todos os repos
 *   5. getStaleRepos: filtra por versão
 *
 * Rodar: `node --test test/setup-repos-registry.test.mjs`
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fsSync from 'node:fs';
import os from 'node:os';
import nodePath from 'node:path';

// Cria diretório temporário para isolar os testes do registry real.
const tmpHome = fsSync.mkdtempSync(nodePath.join(os.tmpdir(), 'repos-registry-test-'));
process.env.PRISMANAGE_HOME = tmpHome;

import {
  readReposRegistry,
  writeReposRegistry,
  registerRepo,
  listRegisteredRepos,
  getStaleRepos,
  reposRegistryPath,
} from '../src/setup/lib/repos-registry.mjs';

// ─── Tests ──────────────────────────────────────────────────────────────────

test('readReposRegistry: retorna estrutura vazia se arquivo não existe', () => {
  const data = readReposRegistry();
  assert.equal(data.version, 1);
  assert.deepEqual(data.repos, {});
});

test('writeReposRegistry + readReposRegistry: round-trip', () => {
  const data = {
    version: 1,
    repos: {
      '/tmp/test-repo': {
        owner: 'test',
        name: 'test-repo',
        prismanage_version: '0.9.0',
        last_setup: '2026-08-06T10:00:00Z',
      },
    },
  };

  writeReposRegistry(data);
  const loaded = readReposRegistry();

  assert.equal(loaded.version, 1);
  assert.equal(loaded.repos['/tmp/test-repo'].owner, 'test');
  assert.equal(loaded.repos['/tmp/test-repo'].name, 'test-repo');
  assert.equal(loaded.repos['/tmp/test-repo'].prismanage_version, '0.9.0');
});

test('registerRepo: upsert (cria + atualiza)', () => {
  // Cria.
  registerRepo('/tmp/repo1', {
    owner: 'user1',
    name: 'repo1',
    prismanage_version: '0.8.0',
  });

  let data = readReposRegistry();
  assert.equal(data.repos['/tmp/repo1'].owner, 'user1');
  assert.equal(data.repos['/tmp/repo1'].prismanage_version, '0.8.0');

  // Atualiza.
  registerRepo('/tmp/repo1', {
    owner: 'user1',
    name: 'repo1',
    prismanage_version: '0.9.0',
  });

  data = readReposRegistry();
  assert.equal(data.repos['/tmp/repo1'].prismanage_version, '0.9.0');
});

test('listRegisteredRepos: lista todos os repos', () => {
  registerRepo('/tmp/repo-a', {
    owner: 'user',
    name: 'repo-a',
    prismanage_version: '0.9.0',
  });
  registerRepo('/tmp/repo-b', {
    owner: 'user',
    name: 'repo-b',
    prismanage_version: '0.8.5',
  });

  const repos = listRegisteredRepos();
  assert.ok(repos.length >= 2);

  const names = repos.map(r => r.name);
  assert.ok(names.includes('repo-a'));
  assert.ok(names.includes('repo-b'));
});

test('getStaleRepos: filtra por versão', () => {
  registerRepo('/tmp/stale-repo', {
    owner: 'user',
    name: 'stale-repo',
    prismanage_version: '0.7.0',
  });
  registerRepo('/tmp/up-to-date-repo', {
    owner: 'user',
    name: 'up-to-date-repo',
    prismanage_version: '0.9.0',
  });

  const stale = getStaleRepos('0.9.0');
  assert.ok(stale.length >= 1);
  const staleRepo = stale.find(r => r.name === 'stale-repo');
  assert.ok(staleRepo);
  assert.equal(staleRepo.installed_version, '0.7.0');
  assert.equal(staleRepo.current_version, '0.9.0');
});

test('reposRegistryPath: retorna path correto', () => {
  const path = reposRegistryPath();
  assert.ok(path.includes('.prismanage'));
  assert.ok(path.endsWith('repos.json'));
});
