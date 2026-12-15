/**
 * test/agent-sync-start.test.mjs — Auditoria de agent/sync/start.mjs:
 * spec bootstrap (--feature) deve viver na worktree, dry-run deve validar,
 * falhas pré-provisionamento não deixam órfãs, parser robusto, guards de args.
 *
 * Rodar: node --test test/agent-sync-start.test.mjs  (workdir: packages/cli)
 * Tudo offline: repos git temporários detached em master, sem rede.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fsSync from 'node:fs';
import os from 'node:os';
import nodePath from 'node:path';
import { fileURLToPath } from 'node:url';

import { git } from '../src/lib/git.mjs';
import agentSyncStart from '../src/agent/sync/start.mjs';

const SCRIPTS_DIR = nodePath.resolve(nodePath.dirname(fileURLToPath(import.meta.url)), '..');
const noopLog = { info() {}, warn() {}, error() {}, success() {}, debug() {} };

function tmpDir(prefix) {
  return fsSync.mkdtempSync(nodePath.join(os.tmpdir(), prefix));
}

/** Repo temp com commit em master, HEAD detached no topo (gate master-fixo ok). */
function detachedRepo(prefix) {
  const root = tmpDir(prefix);
  git(['init', '-q'], { cwd: root });
  git(['config', 'user.email', 'test@example.com'], { cwd: root });
  git(['config', 'user.name', 'Test'], { cwd: root });
  git(['config', 'commit.gpgsign', 'false'], { cwd: root });
  git(['checkout', '-q', '-b', 'master'], { cwd: root, allowFail: true });
  fsSync.writeFileSync(nodePath.join(root, 'a.txt'), 'hello', 'utf8');
  git(['add', 'a.txt'], { cwd: root });
  git(['commit', '-q', '-m', 'init'], { cwd: root });
  git(['checkout', '--detach', 'master'], { cwd: root });
  return root;
}

function makeCtx({ root, args, config = {} }) {
  return { log: noopLog, paths: { root, scripts: SCRIPTS_DIR }, config, args };
}

function writeStatus(root, feature, content, specsRoot = 'docs/especificacoes') {
  const dir = nodePath.join(root, specsRoot, feature);
  fsSync.mkdirSync(dir, { recursive: true });
  fsSync.writeFileSync(nodePath.join(dir, 'status.md'), content, 'utf8');
  return dir;
}

const VALID_STATUS = (branch) => [
  '---',
  'feature: "minha-feat"',
  `branch: "${branch}"`,
  'owner: "Ana"',
  'prefix: "BE"',
  '---',
  '',
].join('\n');

const CORRUPT_STATUS = [
  '---',
  'feature: "minha-feat"',
  'branch: "master"',
  'owner: ""',
  'prefix: ""',
  '---',
  '',
].join('\n');

function cleanup(root) {
  fsSync.rmSync(root, { recursive: true, force: true });
}

test('args.flags undefined / positional undefined → resultado estruturado, sem TypeError', async () => {
  const root = detachedRepo('start-guard-');
  try {
    const semFlags = makeCtx({ root, args: { positional: ['semflags'], dryRun: false } });
    const res1 = await agentSyncStart.run(semFlags);
    assert.equal(res1.ok, true, res1.message);

    const semPositional = makeCtx({ root, args: { flags: {}, dryRun: true } });
    const res2 = await agentSyncStart.run(semPositional);
    assert.equal(res2.ok, false);
    assert.match(res2.message, /nome do agente/i);
  } finally { cleanup(root); }
});

test('--feature inválida (hífen nas bordas / duplo) é rejeitada já no dry-run', async () => {
  const root = detachedRepo('start-feature-');
  try {
    for (const feature of ['-foo', 'foo-', 'foo--bar', '-']) {
      const ctx = makeCtx({
        root,
        args: { positional: ['ag'], dryRun: true, flags: { feature, 'no-sync': true } },
      });
      const res = await agentSyncStart.run(ctx);
      assert.equal(res.ok, false, `feature=${feature} deveria ser rejeitada`);
      assert.match(res.message, /--feature/);
    }
  } finally { cleanup(root); }
});

test('dry-run com spec existente corrompida falha (não promete sucesso)', async () => {
  const root = detachedRepo('start-dry-corrupt-');
  try {
    writeStatus(root, 'minha-feat', CORRUPT_STATUS);
    const ctx = makeCtx({
      root,
      args: { positional: ['ag'], dryRun: true, flags: { feature: 'minha-feat', 'no-sync': true } },
    });
    const res = await agentSyncStart.run(ctx);
    assert.equal(res.ok, false);
    assert.match(res.message, /corrompidos/);
  } finally { cleanup(root); }
});

test('dry-run detalha specs.root configurado, nao o root hardcoded', async () => {
  const root = detachedRepo('start-dry-root-');
  try {
    const ctx = makeCtx({
      root,
      config: { specs: { root: 'specs-custom' } },
      args: {
        positional: ['ag'], dryRun: true,
        flags: { feature: 'nova-feat', owner: 'Ana', prefix: 'BE', 'no-sync': true },
      },
    });
    const res = await agentSyncStart.run(ctx);
    assert.equal(res.ok, true, res.message);
    assert.ok(
      res.details.some((d) => d.includes('specs-custom/nova-feat')),
      `details deveriam citar specs-custom: ${res.details}`,
    );
  } finally { cleanup(root); }
});

test('spec corrompida existente aborta ANTES de provisionar (sem worktree/branch órfãs)', async () => {
  const root = detachedRepo('start-corrupt-pre-');
  try {
    writeStatus(root, 'minha-feat', CORRUPT_STATUS);
    const ctx = makeCtx({
      root,
      args: {
        positional: ['agpre'], dryRun: false,
        flags: { feature: 'minha-feat', owner: 'Ana', prefix: 'BE', 'no-sync': true },
      },
    });
    const res = await agentSyncStart.run(ctx);
    assert.equal(res.ok, false);
    assert.match(res.message, /corrompidos/);
    assert.equal(fsSync.existsSync(nodePath.join(root, 'worktrees', 'agpre')), false,
      'worktree não deveria ter sido criada');
    const br = git(['show-ref', '--verify', '--quiet', 'refs/heads/agent/agpre'], { cwd: root, allowFail: true });
    assert.equal(br.ok, false, 'branch agent/agpre não deveria existir');
  } finally { cleanup(root); }
});

test('spec nova sem --owner/--prefix não nasce corrompida: falha antes de provisionar', async () => {
  const root = detachedRepo('start-nova-sem-owner-');
  try {
    const ctx = makeCtx({
      root,
      args: {
        positional: ['agnova'], dryRun: false,
        flags: { feature: 'nova-feat', 'no-sync': true },
      },
    });
    const res = await agentSyncStart.run(ctx);
    assert.equal(res.ok, false, res.message);
    assert.match(res.message, /--owner|--prefix/);
    assert.equal(fsSync.existsSync(nodePath.join(root, 'worktrees', 'agnova')), false);
    assert.equal(
      fsSync.existsSync(nodePath.join(root, 'docs', 'especificacoes', 'nova-feat', 'status.md')),
      false, 'nenhum scaffold deveria ter sido gerado',
    );
  } finally { cleanup(root); }
});

test('spec nova é scaffoldada DENTRO da worktree (não no dir principal)', async () => {
  const root = detachedRepo('start-scaffold-wt-');
  try {
    const name = 'agwt';
    const ctx = makeCtx({
      root,
      args: {
        positional: [name], dryRun: false,
        flags: { feature: 'nova-feat', owner: 'Ana', prefix: 'BE', 'no-sync': true },
      },
    });
    const res = await agentSyncStart.run(ctx);
    assert.equal(res.ok, true, res.message);
    const wtStatus = nodePath.join(root, 'worktrees', name, 'docs', 'especificacoes', 'nova-feat', 'status.md');
    assert.equal(fsSync.existsSync(wtStatus), true, 'status.md deveria existir na worktree');
    const statusText = fsSync.readFileSync(wtStatus, 'utf8');
    assert.match(statusText, /owner:\s*"Ana"/);
    assert.match(statusText, /prefix:\s*"BE"/);
    assert.match(statusText, new RegExp(`branch:\\s*"agent/${name}"`));
    assert.equal(
      fsSync.existsSync(nodePath.join(root, 'docs', 'especificacoes', 'nova-feat')),
      false, 'scaffold NÃO deveria cair no dir principal',
    );
  } finally { cleanup(root); }
});

test('erro de leitura do status.md (path é diretório) ≠ "metadados corrompidos"', async () => {
  const root = detachedRepo('start-readerr-');
  try {
    const dir = nodePath.join(root, 'docs', 'especificacoes', 'minha-feat');
    fsSync.mkdirSync(nodePath.join(dir, 'status.md'), { recursive: true }); // status.md como DIR
    const ctx = makeCtx({
      root,
      args: { positional: ['ag'], dryRun: true, flags: { feature: 'minha-feat', 'no-sync': true } },
    });
    const res = await agentSyncStart.run(ctx);
    assert.equal(res.ok, false);
    assert.match(res.message, /não foi possível ler/i);
    assert.doesNotMatch(res.message, /corrompidos/);
  } finally { cleanup(root); }
});

test('parseFrontmatter: # dentro de valor entre aspas não é comentário', async () => {
  const root = detachedRepo('start-quoted-hash-');
  try {
    writeStatus(root, 'minha-feat', [
      '---',
      'branch: "agent/aghash" # branch de trabalho',
      'owner: " # Silva"',
      'prefix: "BE #1" # prefixo',
      '---',
      '',
    ].join('\n'));
    // comportamento observável: spec válida (commitada em master) não é
    // rejeitada como corrompida nem na validação prévia nem na da worktree
    git(['checkout', '-q', 'master'], { cwd: root });
    git(['add', 'docs/especificacoes/minha-feat/status.md'], { cwd: root });
    git(['commit', '-q', '-m', 'spec'], { cwd: root });
    git(['checkout', '--detach', 'master'], { cwd: root });
    const ctx = makeCtx({
      root,
      args: { positional: ['aghash'], dryRun: false, flags: { feature: 'minha-feat', 'no-sync': true } },
    });
    const res = await agentSyncStart.run(ctx);
    assert.equal(res.ok, true, res.message);
    const wtStatus = fsSync.readFileSync(
      nodePath.join(root, 'worktrees', 'aghash', 'docs', 'especificacoes', 'minha-feat', 'status.md'), 'utf8',
    );
    assert.match(wtStatus, /owner:\s*" # Silva"/);
  } finally { cleanup(root); }
});

test('divergência main×worktree: falha pós-provision orienta `senescal agent sync remove <nome>`', async () => {
  const root = detachedRepo('start-diverge-');
  try {
    // Spec válida só como arquivo NÃO-commitado no dir principal: a worktree
    // (base master) não a contém → ensureSpec na worktree precisa de --owner.
    writeStatus(root, 'minha-feat', VALID_STATUS('agent/qualquer'));
    const name = 'agdiv';
    const ctx = makeCtx({
      root,
      args: {
        positional: [name], dryRun: false,
        flags: { feature: 'minha-feat', 'no-sync': true },
      },
    });
    const res = await agentSyncStart.run(ctx);
    assert.equal(res.ok, false, res.message);
    const all = JSON.stringify(res);
    assert.match(all, new RegExp(`senescal agent sync remove ${name}`));
    assert.doesNotMatch(all, /remova a worktree manualmente/);
  } finally { cleanup(root); }
});
