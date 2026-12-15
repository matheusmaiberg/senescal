/**
 * test/agent-check-release-notes.test.mjs — plugin agent check release-notes
 * com ctx temp (paths.root temporário + agent fake). Execute:
 * node --test test/agent-check-release-notes.test.mjs
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fsSync from 'node:fs';
import os from 'node:os';
import nodePath from 'node:path';

import plugin from '../src/agent/check/release-notes.mjs';

function makeCtx({ installedVersion, file = 'senescal-orchestrator.md', key = 'senescal_version', rawContent } = {}) {
  const root = fsSync.mkdtempSync(nodePath.join(os.tmpdir(), 'senescal-release-notes-'));
  if (rawContent !== undefined || installedVersion !== undefined) {
    const agentsDir = nodePath.join(root, '.claude', 'agents');
    fsSync.mkdirSync(agentsDir, { recursive: true });
    fsSync.writeFileSync(
      nodePath.join(agentsDir, file),
      rawContent ?? `---\nname: senescal-orchestrator\n${key}: ${installedVersion}\nagent_revision: 1\n---\n`,
      'utf8',
    );
  }
  return { paths: { root } };
}

const pkgVersion = JSON.parse(
  fsSync.readFileSync(new URL('../package.json', import.meta.url), 'utf8'),
).version;

test('release-notes: sem .claude instalado → nada a comparar', async () => {
  const r = await plugin.run(makeCtx());
  assert.equal(r.ok, true);
  assert.match(r.message, /nada a comparar/);
});

test('release-notes: agent na versão do pacote → Atualizado', async () => {
  const r = await plugin.run(makeCtx({ installedVersion: pkgVersion }));
  assert.equal(r.ok, true);
  assert.equal(r.stale, false);
  assert.match(r.message, new RegExp(`Atualizado \\(${pkgVersion.replace(/\./g, '\\.')}\\)`));
});

test('release-notes: agent desatualizado → stale com seção do CHANGELOG', async () => {
  const r = await plugin.run(makeCtx({ installedVersion: '0.0.1' }));
  assert.equal(r.ok, true);
  assert.equal(r.stale, true);
  assert.equal(r.installed_version, '0.0.1');
  assert.equal(r.current_version, pkgVersion);
  assert.ok(r.details.length > 0);
  assert.ok(
    r.details.some((l) => l.includes(`## v${pkgVersion}`)),
    'details contém o heading da versão atual',
  );
  assert.ok(r.details.every((l) => !l.includes('\r')), 'details sem \\r residual (CRLF)');
});

test('release-notes: só arquivo legado prismanage-orchestrator.md → stale com details', async () => {
  const r = await plugin.run(makeCtx({
    installedVersion: '0.0.1',
    file: 'prismanage-orchestrator.md',
    key: 'prismanage_version',
  }));
  assert.equal(r.ok, true);
  assert.equal(r.stale, true);
  assert.equal(r.installed_version, '0.0.1');
  assert.ok(r.details.some((l) => l.includes(`## v${pkgVersion}`)));
});

test('release-notes: arquivo sem versão legível → branch própria, sem stale e sem "Atualizado"', async () => {
  const r = await plugin.run(makeCtx({ rawContent: '---\nname: senescal-orchestrator\n---\n' }));
  assert.equal(r.ok, true);
  assert.match(r.message, /Sem versão legível em/);
  assert.doesNotMatch(r.message, /Atualizado/);
  assert.equal('stale' in r, false, 'sem campo stale (como a branch sem-.claude)');
  assert.ok(r.details.some((l) => l.includes('setup run claude')), 'hint de setup run claude');
});
