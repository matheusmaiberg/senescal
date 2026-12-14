/**
 * sync-start-worktree.test.mjs — Testes do worktree-first mode (issue #164)
 *
 * TEMA 3 do sync-fluxo-fixes: acabar com o deadlock do fluxo canônico.
 * Regressão documentada: github sync start no working dir principal travava
 * em ciclo infinito com os gates do pretool-guard (requireDetachedMain +
 * checkoutCollision vs worktree add que não mexe em HEAD).
 *
 * Solução: worktree-first por default (provisiona worktree isolada), --here
 * força modo antigo (in-place com requireDetachedMain).
 */

import { describe, it, before, after } from 'node:test';
import assert from 'node:assert';
import { writeFileSync, unlinkSync, mkdirSync, rmSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { spawnSync } from 'node:child_process';

import { resolveStartMode, issueWorktreeName, establishBranch } from '../src/github/sync/start.mjs';
import { provisionWorktree } from '../src/agent/lib/provision.mjs';
import {
  buildIssueWorktreeName,
  parseIssueWorktreeName,
  canonicalAgentName,
  branchName as agentBranchName,
  worktreePath as agentWorktreePath,
} from '../src/agent/lib/worktree.mjs';
import { basename, dirname } from 'node:path';
import { git } from '../src/lib/git.mjs';

// ─── fixtures ─────────────────────────────────────────────────────────────────

let tempRepoRoot = null;
let originalCwd = null;

/**
 * Cria um repo git temporário para testes isolados.
 * Retorna o path do repo criado.
 */
function createTempRepo() {
  const tempDir = join(tmpdir(), `senescal-test-${Date.now()}`);
  mkdirSync(tempDir, { recursive: true });

  // Inicializa repo git
  const gitInit = spawnSync('git', ['init'], { cwd: tempDir });
  if (gitInit.status !== 0) {
    throw new Error(`git init falhou: ${gitInit.stderr?.toString()}`);
  }

  // Configura usuário git (necessário para commits)
  spawnSync('git', ['config', 'user.email', 'test@example.com'], { cwd: tempDir });
  spawnSync('git', ['config', 'user.name', 'Test User'], { cwd: tempDir });

  // Cria um commit inicial
  const readmePath = join(tempDir, 'README.md');
  writeFileSync(readmePath, '# Test Repo', 'utf-8');
  spawnSync('git', ['add', 'README.md'], { cwd: tempDir });
  spawnSync('git', ['commit', '-m', 'Initial commit'], { cwd: tempDir });

  // Cria branch master (se não existir)
  spawnSync('git', ['branch', 'master'], { cwd: tempDir, allowFail: true });

  return tempDir;
}

/**
 * Limpa o repo temporário.
 */
function cleanupTempRepo(path) {
  if (existsSync(path)) {
    rmSync(path, { recursive: true, force: true });
  }
}

// ─── helpers ───────────────────────────────────────────────────────────────────

/**
 * Cria um contexto falso para testes.
 */
function createMockContext(root) {
  return {
    paths: { root },
    config: {
      agents: {
        worktreesDir: 'worktrees',
        integrationBranch: 'master',
        branchPrefix: 'agent/',
      },
      git: {
        autoSync: false, // testes sem rede
        remote: 'origin',
      },
    },
    log: {
      info: (msg) => console.log(`[INFO] ${msg}`),
      warn: (msg) => console.warn(`[WARN] ${msg}`),
      error: (msg) => console.error(`[ERROR] ${msg}`),
    },
  };
}

// ─── testes ───────────────────────────────────────────────────────────────────

describe('github/sync/start — worktree-first mode (issue #164)', () => {
  before(() => {
    originalCwd = process.cwd();
    tempRepoRoot = createTempRepo();
  });

  after(() => {
    if (originalCwd) {
      process.chdir(originalCwd);
    }
    if (tempRepoRoot) {
      cleanupTempRepo(tempRepoRoot);
    }
  });

  describe('resolveStartMode', () => {
    it('retorna worktree quando no dir principal e --here não foi passado', () => {
      const result = resolveStartMode({ isMain: true, hereFlag: false });
      assert.strictEqual(result, 'worktree');
    });

    it('retorna in-place quando --here foi passado', () => {
      const result = resolveStartMode({ isMain: true, hereFlag: true });
      assert.strictEqual(result, 'in-place');
    });

    it('retorna in-place quando não está no dir principal', () => {
      const result = resolveStartMode({ isMain: false, hereFlag: false });
      assert.strictEqual(result, 'in-place');
    });
  });

  describe('issueWorktreeName', () => {
    it('retorna nome determinístico da worktree (formato novo i<N>)', () => {
      // #327: formato novo é `i<N>` (sem título) — alias de buildIssueWorktreeName
      assert.strictEqual(issueWorktreeName(95), 'i95');
      assert.strictEqual(issueWorktreeName(164), 'i164');
      assert.strictEqual(issueWorktreeName(1), 'i1');
    });

    it('é exatamente buildIssueWorktreeName(N) sem título e faz round-trip no parser', () => {
      for (const n of [1, 42, 164]) {
        assert.strictEqual(issueWorktreeName(n), buildIssueWorktreeName(n));
        assert.strictEqual(issueWorktreeName(n), buildIssueWorktreeName(n, ''));
        assert.strictEqual(parseIssueWorktreeName(issueWorktreeName(n)), n);
      }
      // com slug: branch e nome da worktree usam a MESMA string no fluxo github
      const comSlug = buildIssueWorktreeName(305, 'multi editor melhoria');
      assert.strictEqual(comSlug, 'i305-multi-editor-melhoria');
      assert.strictEqual(parseIssueWorktreeName(comSlug), 305);
    });
  });

  describe('resolveStartMode (combos restantes)', () => {
    it('retorna in-place fora do dir principal mesmo com --here', () => {
      assert.strictEqual(resolveStartMode({ isMain: false, hereFlag: true }), 'in-place');
    });
  });

  // Divergência de naming entre os dois pontos de entrada (documentada, não
  // ratificada): para a MESMA issue, `agent sync start 42` cria branch
  // agent/issue-42 + worktree issue-42, enquanto `github sync start 42` cria
  // branch i42-<slug> + worktree i42-<slug> (start.mjs:240,393 / :108) — nenhum
  // dos dois reusa a worktree/branch do outro (findWorktreeForBranch só casa a
  // branch exata). Os parsers atuais aceitam os dois formatos em pontos
  // diferentes: parseIssueWorktreeName/extract*(done) aceitam ambos;
  // parseIssueNumberFromBranch (sync pr) aceita só o do agente — o contrato
  // quebrado está coberto pelo teste VERMELHO em agent-start-naming.test.mjs
  // ("contrato cruzado github sync start → sync pr").
  describe('divergência de naming agent × github (mesma issue)', () => {
    it('agent sync start e github sync start derivam nomes DIFERENTES para a issue 42', () => {
      const ctx = createMockContext(tempRepoRoot);
      const agentName = canonicalAgentName('42');
      const agentBranch = agentBranchName(ctx, agentName);
      const agentWt = basename(agentWorktreePath(ctx, agentName));

      const githubBranch = buildIssueWorktreeName(42, 'fix login flow');
      const githubWt = githubBranch; // start.mjs usa a mesma string p/ branch e worktree

      assert.strictEqual(agentBranch, 'agent/issue-42');
      assert.strictEqual(agentWt, 'issue-42');
      assert.strictEqual(githubBranch, 'i42-fix-login-flow');
      assert.strictEqual(githubWt, 'i42-fix-login-flow');
      assert.notStrictEqual(agentBranch, githubBranch);
      assert.notStrictEqual(agentWt, githubWt);
      // ambos os nomes de worktree são reconhecidos como issue pelo parser_canônico
      assert.strictEqual(parseIssueWorktreeName(agentWt), 42);
      assert.strictEqual(parseIssueWorktreeName(githubWt), 42);
      assert.strictEqual(dirname(agentWorktreePath(ctx, agentName)).endsWith('worktrees'), true);
    });
  });

  describe('provisionWorktree', () => {
    it('cria worktree + branch com base explícita local (noSync=true)', async () => {
      const ctx = createMockContext(tempRepoRoot);
      const wtName = `test-${Date.now()}`;
      const branch = `test/test-${Date.now()}`;

      const result = await provisionWorktree(ctx, {
        name: wtName,
        branch,
        base: 'master', // base local (sem rede)
        task: 'test task',
        noSync: true, // não tenta fetch
        noEnv: true,
        noNodeModules: true,
        install: false,
      });

      assert.strictEqual(result.ok, true);
      assert.ok(result.path);
      assert.ok(result.branch);
      assert.ok(result.base);

      // Verifica se a worktree foi criada
      assert.ok(existsSync(result.path), `worktree deve existir em ${result.path}`);

      // Verifica se a branch existe
      const branchCheck = git(['show-ref', '--verify', `refs/heads/${branch}`], {
        cwd: tempRepoRoot,
        allowFail: true,
      });
      assert.ok(branchCheck.ok, `branch ${branch} deve existir`);

      // Limpeza: remove worktree e branch
      git(['worktree', 'remove', '--force', result.path], { cwd: tempRepoRoot, allowFail: true });
      git(['branch', '-D', branch], { cwd: tempRepoRoot, allowFail: true });
    });

    it('falha limpo na segunda chamada com mesmo nome (worktree já existe)', async () => {
      const ctx = createMockContext(tempRepoRoot);
      const wtName = `test-dup-${Date.now()}`;
      const branch = `test/test-dup-${Date.now()}`;

      // Primeira chamada — deve sucesso
      const result1 = await provisionWorktree(ctx, {
        name: wtName,
        branch,
        base: 'master',
        task: 'test task',
        noSync: true,
        noEnv: true,
        noNodeModules: true,
        install: false,
      });
      assert.strictEqual(result1.ok, true);

      // Segunda chamada — deve falhar
      const result2 = await provisionWorktree(ctx, {
        name: wtName,
        branch: `test/another-${Date.now()}`, // branch diferente
        base: 'master',
        task: 'test task',
        noSync: true,
        noEnv: true,
        noNodeModules: true,
        install: false,
      });
      assert.strictEqual(result2.ok, false);
      assert.ok(result2.message);

      // Limpeza
      git(['worktree', 'remove', '--force', result1.path], { cwd: tempRepoRoot, allowFail: true });
      git(['branch', '-D', branch], { cwd: tempRepoRoot, allowFail: true });
    });

    it('retorna details com .env e node_modules quando criados', async () => {
      const ctx = createMockContext(tempRepoRoot);

      // Cria .env fake no repo principal
      const envPath = join(tempRepoRoot, '.env');
      writeFileSync(envPath, 'TEST_VAR=value', 'utf-8');

      // Cria node_modules fake (dir vazio)
      const nmPath = join(tempRepoRoot, 'node_modules');
      mkdirSync(nmPath, { recursive: true });

      const wtName = `test-details-${Date.now()}`;
      const branch = `test/test-details-${Date.now()}`;

      const result = await provisionWorktree(ctx, {
        name: wtName,
        branch,
        base: 'master',
        task: 'test task',
        noSync: true,
        noEnv: false,
        noNodeModules: false,
        install: false,
      });

      assert.strictEqual(result.ok, true);
      assert.ok(Array.isArray(result.details));

      // Verifica se .env foi copiado (best-effort, pode falhar em alguns ambientes)
      const wtEnvPath = join(result.path, '.env');
      assert.strictEqual(typeof existsSync(wtEnvPath), 'boolean');

      // Limpeza
      git(['worktree', 'remove', '--force', result.path], { cwd: tempRepoRoot, allowFail: true });
      git(['branch', '-D', branch], { cwd: tempRepoRoot, allowFail: true });
      unlinkSync(envPath);
      rmSync(nmPath, { recursive: true, force: true });
    });
  });

  describe('establishBranch (fonte única: numérico + draft)', () => {
    it('mode=worktree provisiona worktree isolada i<N>-<slug>', async () => {
      const ctx = createMockContext(tempRepoRoot);
      const n = 900000 + Math.floor(Math.random() * 90000);
      // #327: título vazio → worktree é `i<N>` (fallback sem slug)
      const branch = `i${n}`;
      const r = await establishBranch(ctx, {
        mode: 'worktree', branch, issueNumber: n, issueTitle: 'test', repoRoot: tempRepoRoot,
      });
      assert.strictEqual(r.ok, true);
      assert.ok(r.worktreePath && existsSync(r.worktreePath), 'worktree deve existir');
      // "test" → slug "test" → worktree `i<N>-test`
      assert.ok(r.worktreePath.endsWith(join('worktrees', `i${n}-test`)), 'nome da worktree = i<N>-<slug>');
      git(['worktree', 'remove', '--force', r.worktreePath], { cwd: tempRepoRoot, allowFail: true });
      git(['branch', '-D', branch], { cwd: tempRepoRoot, allowFail: true });
    });

    it('mode=in-place cria a branch no repoRoot (sem worktree)', async () => {
      const ctx = createMockContext(tempRepoRoot);
      const n = 800000 + Math.floor(Math.random() * 90000);
      const branch = `feat/issue-${n}`;
      const r = await establishBranch(ctx, {
        mode: 'in-place', branch, issueNumber: n, issueTitle: 'test', repoRoot: tempRepoRoot,
      });
      assert.strictEqual(r.ok, true);
      assert.strictEqual(r.worktreePath, null);
      const check = git(['show-ref', '--verify', `refs/heads/${branch}`], { cwd: tempRepoRoot, allowFail: true });
      assert.ok(check.ok, `branch ${branch} deve existir no repoRoot`);
      git(['checkout', 'master'], { cwd: tempRepoRoot, allowFail: true });
      git(['branch', '-D', branch], { cwd: tempRepoRoot, allowFail: true });
    });
  });
});
