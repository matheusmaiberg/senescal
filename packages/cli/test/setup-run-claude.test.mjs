/**
 * test/setup-run-claude.test.mjs — setup/run/claude.mjs
 *
 * Cobre a regressão real que motivou este arquivo: os templates ficaram
 * dessincronizados da instalação em produção (só 2 dos 5 hooks eram
 * provisionados, e o `session-guard`/`pretool-guard` do template invocavam um
 * caminho vendorizado que nenhum projeto atual possui). Este teste garante
 * que `setup run claude`:
 *   (a) cria os 5 arquivos de hook em .claude/hooks/
 *   (b) mescla os 5 blocos correspondentes em settings.json (SessionStart x2,
 *       PreToolUse x2, PostToolUse x1)
 *   (c) é idempotente na segunda execução
 *   (d) dry-run não escreve nada
 *
 * Hermético: tmpDir + ctx fake no contrato público run(ctx).
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fsSync from 'node:fs';
import os from 'node:os';
import nodePath from 'node:path';

import { resetProjectRootCache } from '../src/_engine/root.mjs';
import { invalidateManageConfig } from '../src/lib/manage-config.mjs';
import claudePlugin from '../src/setup/run/claude.mjs';

const EXPECTED_HOOK_FILES = [
  'session-guard.mjs',
  'session-rehydrate.mjs',
  'pretool-guard.mjs',
  'pretool-prismanage-lock.mjs',
  'posttool-clear-hint.mjs',
];

function tmpDir(prefix) {
  return fsSync.realpathSync(fsSync.mkdtempSync(nodePath.join(os.tmpdir(), prefix)));
}
function writeCanonical(dir, obj = {}) {
  const d = nodePath.join(dir, '.prismanage');
  fsSync.mkdirSync(d, { recursive: true });
  fsSync.writeFileSync(nodePath.join(d, 'config.json'), JSON.stringify(obj), 'utf8');
}
async function withRoot(root, fn) {
  const prev = process.env.PRISMANAGE_ROOT;
  resetProjectRootCache(); invalidateManageConfig();
  process.env.PRISMANAGE_ROOT = root;
  try { return await fn(); }
  finally {
    resetProjectRootCache(); invalidateManageConfig();
    if (prev === undefined) delete process.env.PRISMANAGE_ROOT;
    else process.env.PRISMANAGE_ROOT = prev;
  }
}
function ctx(root, { dryRun = false, overwrite = false } = {}) {
  return {
    log: { info() {}, warn() {}, success() {}, error() {} },
    paths: { root },
    args: { dryRun, flags: { overwrite } },
  };
}
function readJson(p) { return JSON.parse(fsSync.readFileSync(p, 'utf8')); }

test('(a) instalação limpa cria os 5 arquivos de hook', async () => {
  const dir = tmpDir('src-hooks-files-');
  try {
    writeCanonical(dir, { repo: { owner: 'a', name: 'b' } });
    await withRoot(dir, async () => {
      const r = await claudePlugin.run(ctx(dir));
      assert.equal(r.ok, true);
      for (const file of EXPECTED_HOOK_FILES) {
        const p = nodePath.join(dir, '.claude', 'hooks', file);
        assert.ok(fsSync.existsSync(p), `esperava ${file} criado`);
      }
    });
  } finally { fsSync.rmSync(dir, { recursive: true, force: true }); }
});

test('(b) settings.json recebe os 5 blocos de hook nos eventos certos', async () => {
  const dir = tmpDir('src-hooks-settings-');
  try {
    writeCanonical(dir, { repo: { owner: 'a', name: 'b' } });
    await withRoot(dir, async () => {
      await claudePlugin.run(ctx(dir));
      const settings = readJson(nodePath.join(dir, '.claude', 'settings.json'));
      assert.equal(settings.hooks.SessionStart.length, 2, 'SessionStart: session-guard + session-rehydrate');
      assert.equal(settings.hooks.PreToolUse.length, 2, 'PreToolUse: pretool-guard + pretool-prismanage-lock');
      assert.equal(settings.hooks.PostToolUse.length, 1, 'PostToolUse: posttool-clear-hint');

      const allCommands = [
        ...settings.hooks.SessionStart,
        ...settings.hooks.PreToolUse,
        ...settings.hooks.PostToolUse,
      ].flatMap(block => block.hooks.map(h => h.command));
      for (const file of EXPECTED_HOOK_FILES) {
        assert.ok(
          allCommands.some(c => c.includes(file)),
          `esperava comando referenciando ${file} em settings.json`,
        );
      }
    });
  } finally { fsSync.rmSync(dir, { recursive: true, force: true }); }
});

test('(c) segunda execução é idempotente (sem duplicar hooks)', async () => {
  const dir = tmpDir('src-hooks-idempotent-');
  try {
    writeCanonical(dir, { repo: { owner: 'a', name: 'b' } });
    await withRoot(dir, async () => {
      await claudePlugin.run(ctx(dir));
      const r2 = await claudePlugin.run(ctx(dir));
      assert.equal(r2.ok, true);
      const settings = readJson(nodePath.join(dir, '.claude', 'settings.json'));
      assert.equal(settings.hooks.SessionStart.length, 2);
      assert.equal(settings.hooks.PreToolUse.length, 2);
      assert.equal(settings.hooks.PostToolUse.length, 1);
      assert.match(r2.message, /já presentes|0 arquivo\(s\)/);
    });
  } finally { fsSync.rmSync(dir, { recursive: true, force: true }); }
});

test('(d) dry-run não escreve nada', async () => {
  const dir = tmpDir('src-hooks-dry-');
  try {
    writeCanonical(dir, { repo: { owner: 'a', name: 'b' } });
    await withRoot(dir, async () => {
      const r = await claudePlugin.run(ctx(dir, { dryRun: true }));
      assert.equal(r.ok, true);
      assert.equal(r.dry_run, true);
      assert.ok(!fsSync.existsSync(nodePath.join(dir, '.claude')), 'nenhum arquivo escrito');
    });
  } finally { fsSync.rmSync(dir, { recursive: true, force: true }); }
});

// Regressão issue #69: {{WORKDIR}} não é mais tokenizado a partir de
// paths.root — os docs/workflows resolvem a raiz do worktree principal em
// RUNTIME (`git worktree list --porcelain`). Prova de ponta: provisiona para
// um dir temporário (que simula rodar de dentro de uma worktree qualquer) e
// confirma que nenhum recurso gerado carrega o path absoluto do dir usado no
// provisionamento nem o token `{{WORKDIR}}` residual.
test('(e) docs provisionados não têm path absoluto baked nem {{WORKDIR}} residual', async () => {
  const dir = tmpDir('src-workdir-runtime-');
  try {
    writeCanonical(dir, { repo: { owner: 'a', name: 'b' } });
    await withRoot(dir, async () => {
      const r = await claudePlugin.run(ctx(dir));
      assert.equal(r.ok, true);

      const dirForward = dir.replace(/\\/g, '/');
      const scanRoots = ['agents', 'skills', 'workflows']
        .map(sub => nodePath.join(dir, '.claude', sub))
        .filter(p => fsSync.existsSync(p));
      assert.ok(scanRoots.length > 0, 'esperava pelo menos agents/skills/workflows provisionados');

      const offenders = [];
      for (const scanRoot of scanRoots) {
        for (const file of fsSync.readdirSync(scanRoot)) {
          const full = nodePath.join(scanRoot, file);
          if (!fsSync.statSync(full).isFile()) continue;
          const content = fsSync.readFileSync(full, 'utf8');
          if (content.includes('{{WORKDIR}}')) offenders.push(`${file}: token {{WORKDIR}} residual`);
          if (content.includes(dirForward) || content.includes(dir)) {
            offenders.push(`${file}: path absoluto do dir de provisionamento baked no conteúdo`);
          }
        }
      }
      assert.deepEqual(offenders, [], `esperava zero ocorrência, achou: ${offenders.join('; ')}`);

      // Confirma que a resolução em runtime (não o token) é o que sobrou.
      const skillContent = fsSync.readFileSync(nodePath.join(dir, '.claude', 'skills', 'prismanage.md'), 'utf8');
      assert.match(skillContent, /git worktree list --porcelain/, 'esperava resolução runtime de WORKDIR no skill prismanage.md');
      assert.doesNotMatch(skillContent, /WORKDIR = \S/, 'WORKDIR não deve mais ser declarado como valor fixo');
    });
  } finally { fsSync.rmSync(dir, { recursive: true, force: true }); }
});
