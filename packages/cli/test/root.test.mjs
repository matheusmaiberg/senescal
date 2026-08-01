/**
 * Testes do resolvedor ÚNICO de raiz + paths (_engine/root.mjs).
 *
 * Cobre a PRECEDÊNCIA de resolveProjectRoot() e o merge de resolvePaths(),
 * cada caso ISOLADO num tmp dir (padrão dos outros testes; node:test, offline).
 * resetProjectRootCache() zera o memo entre casos — a resolução é memoizada por
 * processo, então sem o reset um caso vazaria no seguinte.
 *
 * NÃO exercita nenhum comportamento novo: apenas trava o contrato do resolver.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fsSync from 'node:fs';
import os from 'node:os';
import nodePath from 'node:path';
import { execFileSync } from 'node:child_process';

import {
  resolveProjectRoot,
  resetProjectRootCache,
  resolvePaths,
  DEFAULT_PATHS,
  PACKAGE_ROOT,
} from '../src/_engine/root.mjs';

const CONFIG_FILENAME = 'manage.config.json';

/** tmp dir com realpath resolvido (evita mismatch de symlink no macOS). */
function tmpDir(prefix) {
  return fsSync.realpathSync(fsSync.mkdtempSync(nodePath.join(os.tmpdir(), prefix)));
}

function writeConfig(dir, obj = {}) {
  fsSync.mkdirSync(dir, { recursive: true });
  fsSync.writeFileSync(nodePath.join(dir, CONFIG_FILENAME), JSON.stringify(obj), 'utf8');
}

/** Salva/limpa PRISMANAGE_ROOT e o memo ao redor de um caso. */
function withCleanEnv(fn) {
  const originalRoot = process.env.PRISMANAGE_ROOT;
  const originalDebug = process.env.PRISMANAGE_DEBUG;
  resetProjectRootCache();
  try {
    return fn();
  } finally {
    if (originalRoot === undefined) delete process.env.PRISMANAGE_ROOT;
    else process.env.PRISMANAGE_ROOT = originalRoot;
    if (originalDebug === undefined) delete process.env.PRISMANAGE_DEBUG;
    else process.env.PRISMANAGE_DEBUG = originalDebug;
    resetProjectRootCache();
  }
}

// ─── (a) PRISMANAGE_ROOT: override absoluto vence tudo ──────────────────────────

test('resolveProjectRoot: env PRISMANAGE_ROOT (absoluto e existente) vence', () => {
  const root = tmpDir('root-env-');
  const child = nodePath.join(root, 'sub', 'dir');
  fsSync.mkdirSync(child, { recursive: true });
  // Ancestral do child TEM um config — mas o env deve ter precedência sobre ele.
  writeConfig(root, { site: { name: 'x' } });

  withCleanEnv(() => {
    process.env.PRISMANAGE_ROOT = root;
    // Mesmo passando um cwd que acharia config por walk-up, o env vence.
    assert.equal(resolveProjectRoot({ cwd: child, force: true }), root);
  });

  fsSync.rmSync(root, { recursive: true, force: true });
});

test('resolveProjectRoot: PRISMANAGE_ROOT inexistente/relativo é ignorado (cai para walk-up)', () => {
  const root = tmpDir('root-env-bad-');
  writeConfig(root, {});

  withCleanEnv(() => {
    // caminho absoluto porém inexistente → ignorado
    process.env.PRISMANAGE_ROOT = nodePath.join(root, 'nao-existe-xyz');
    assert.equal(resolveProjectRoot({ cwd: root, force: true }), root);

    // caminho relativo → ignorado (isAbsExisting exige absoluto)
    resetProjectRootCache();
    process.env.PRISMANAGE_ROOT = 'relativo/nao/absoluto';
    assert.equal(resolveProjectRoot({ cwd: root, force: true }), root);
  });

  fsSync.rmSync(root, { recursive: true, force: true });
});

// ─── (b) walk-up: 1º ancestral com manage.config.json (closest-wins) ────────────

test('resolveProjectRoot: walk-up acha o config no ancestral a partir de um cwd fundo', () => {
  const root = tmpDir('root-walk-');
  const deep = nodePath.join(root, 'a', 'b', 'c');
  fsSync.mkdirSync(deep, { recursive: true });
  writeConfig(root, {});

  withCleanEnv(() => {
    delete process.env.PRISMANAGE_ROOT;
    assert.equal(resolveProjectRoot({ cwd: deep, force: true }), root);
  });

  fsSync.rmSync(root, { recursive: true, force: true });
});

test('resolveProjectRoot: closest-wins — config aninhado mais próximo tem precedência', () => {
  const root = tmpDir('root-closest-');
  const nested = nodePath.join(root, 'pkg');
  const deep = nodePath.join(nested, 'x', 'y');
  fsSync.mkdirSync(deep, { recursive: true });
  writeConfig(root, {});    // ancestral distante
  writeConfig(nested, {});  // ancestral MAIS próximo → deve vencer

  withCleanEnv(() => {
    delete process.env.PRISMANAGE_ROOT;
    assert.equal(resolveProjectRoot({ cwd: deep, force: true }), nested);
  });

  fsSync.rmSync(root, { recursive: true, force: true });
});

// ─── (c) fallback: sem config e sem git → não lança, retorna algo determinístico ─

test('resolveProjectRoot: sem config e fora de git não lança (fallback legado)', () => {
  const root = tmpDir('root-fallback-');
  // Sem manage.config.json em lugar nenhum da cadeia e (idealmente) fora de um
  // repo git. O contrato é: NÃO lançar e retornar um caminho absoluto.
  withCleanEnv(() => {
    delete process.env.PRISMANAGE_ROOT;
    let resolved;
    assert.doesNotThrow(() => {
      resolved = resolveProjectRoot({ cwd: root, force: true });
    });
    assert.equal(typeof resolved, 'string');
    assert.ok(nodePath.isAbsolute(resolved), 'fallback deve ser caminho absoluto');
  });

  fsSync.rmSync(root, { recursive: true, force: true });
});

test('resolveProjectRoot: fallback legado = um nível acima do PACKAGE_ROOT quando sem config/git', () => {
  // Só valida a forma do fallback #4 (resolve(PACKAGE_ROOT, "..")) sem depender
  // de ambiente git: garante que PACKAGE_ROOT aponta para o dir do pacote (contém
  // bin/ e src/), que é a base do fallback documentado.
  assert.ok(fsSync.existsSync(nodePath.join(PACKAGE_ROOT, 'src', '_engine', 'root.mjs')),
    'PACKAGE_ROOT deve conter src/_engine/root.mjs');
  assert.ok(fsSync.existsSync(nodePath.join(PACKAGE_ROOT, 'bin', 'prismanage.mjs')),
    'PACKAGE_ROOT deve conter bin/prismanage.mjs');
});

// ─── (d) resolvePaths: DEFAULT_PATHS + overrides do bloco `paths` ───────────────

test('resolvePaths: aplica DEFAULT_PATHS relativos ao root (sem overrides)', () => {
  const root = tmpDir('paths-def-');
  const abs = resolvePaths(root, {});

  assert.equal(abs.root, nodePath.resolve(root));
  for (const [key, rel] of Object.entries(DEFAULT_PATHS)) {
    assert.equal(abs[key], nodePath.resolve(root, rel), `${key} deve resolver de DEFAULT_PATHS`);
  }
  // scripts é SEMPRE o packageRoot, independente do config.
  assert.equal(abs.scripts, PACKAGE_ROOT);

  fsSync.rmSync(root, { recursive: true, force: true });
});

test('resolvePaths: overrides do bloco paths sobrescrevem só as chaves dadas (merge raso)', () => {
  const root = tmpDir('paths-over-');
  const cfg = { paths: { data: 'conteudo/dados', docs: 'documentacao' } };
  const abs = resolvePaths(root, cfg);

  // chaves sobrescritas
  assert.equal(abs.data, nodePath.resolve(root, 'conteudo/dados'));
  assert.equal(abs.docs, nodePath.resolve(root, 'documentacao'));
  // chaves NÃO sobrescritas mantêm o default
  assert.equal(abs.app, nodePath.resolve(root, DEFAULT_PATHS.app));
  assert.equal(abs.dist, nodePath.resolve(root, DEFAULT_PATHS.dist));
  // scripts imutável
  assert.equal(abs.scripts, PACKAGE_ROOT);

  fsSync.rmSync(root, { recursive: true, force: true });
});

test('resolvePaths: cfg sem bloco paths (ou undefined) usa só os defaults', () => {
  const root = tmpDir('paths-nocfg-');
  const a = resolvePaths(root);            // cfg default = {}
  const b = resolvePaths(root, { foo: 1 }); // cfg sem paths
  for (const key of Object.keys(DEFAULT_PATHS)) {
    assert.equal(a[key], nodePath.resolve(root, DEFAULT_PATHS[key]));
    assert.equal(b[key], nodePath.resolve(root, DEFAULT_PATHS[key]));
  }
  fsSync.rmSync(root, { recursive: true, force: true });
});

// ─── (e) guard walk-up: warn quando config != git-toplevel (só com DEBUG) ────────

test('resolveProjectRoot: guard avisa (stderr) quando config difere do git-toplevel sob DEBUG', () => {
  // git disponível? Sem git, o guard nunca dispara — pulamos o caso.
  let hasGit = true;
  try {
    execFileSync('git', ['--version'], { stdio: ['ignore', 'ignore', 'ignore'] });
  } catch {
    hasGit = false;
  }

  const repo = tmpDir('root-guard-');
  try {
    if (hasGit) {
      execFileSync('git', ['init', '-q'], { cwd: repo });
    }
    // Config aninhado abaixo do toplevel do git → closest-wins usa o aninhado,
    // que difere do git-toplevel (repo). Com DEBUG, deve avisar no stderr.
    const nested = nodePath.join(repo, 'pkg');
    writeConfig(nested, {});
    const cwd = nodePath.join(nested, 'deep');
    fsSync.mkdirSync(cwd, { recursive: true });

    const warnings = [];
    const originalErr = console.error;
    console.error = (...a) => warnings.push(a.join(' '));

    withCleanEnv(() => {
      delete process.env.PRISMANAGE_ROOT;
      process.env.PRISMANAGE_DEBUG = '1';
      try {
        const resolved = resolveProjectRoot({ cwd, force: true });
        // closest-wins: o config aninhado vence, independentemente do git.
        assert.equal(resolved, nested);
      } finally {
        console.error = originalErr;
      }
    });

    if (hasGit) {
      const warned = warnings.some((w) => /manage\.config\.json/.test(w) && /git toplevel/.test(w));
      assert.ok(warned, 'deve avisar que o config difere do git-toplevel sob DEBUG');
    }
  } finally {
    fsSync.rmSync(repo, { recursive: true, force: true });
  }
});

test('resolveProjectRoot: SEM DEBUG o guard não emite ruído em stderr', () => {
  let hasGit = true;
  try {
    execFileSync('git', ['--version'], { stdio: ['ignore', 'ignore', 'ignore'] });
  } catch {
    hasGit = false;
  }

  const repo = tmpDir('root-guard-quiet-');
  try {
    if (hasGit) execFileSync('git', ['init', '-q'], { cwd: repo });
    const nested = nodePath.join(repo, 'pkg');
    writeConfig(nested, {});
    const cwd = nodePath.join(nested, 'deep');
    fsSync.mkdirSync(cwd, { recursive: true });

    const warnings = [];
    const originalErr = console.error;
    console.error = (...a) => warnings.push(a.join(' '));

    withCleanEnv(() => {
      delete process.env.PRISMANAGE_ROOT;
      delete process.env.PRISMANAGE_DEBUG; // sem DEBUG → silêncio
      try {
        assert.equal(resolveProjectRoot({ cwd, force: true }), nested);
      } finally {
        console.error = originalErr;
      }
    });

    const noisy = warnings.some((w) => /git toplevel/.test(w));
    assert.equal(noisy, false, 'sem DEBUG não deve poluir o stderr');
  } finally {
    fsSync.rmSync(repo, { recursive: true, force: true });
  }
});

// ─── (f) #336: worktree ignora PRISMANAGE_ROOT contaminado ────────────────────

/** Helper: git disponível? (cache simples) */
function hasGit() {
  try {
    execFileSync('git', ['--version'], { stdio: ['ignore', 'ignore', 'ignore'] });
    return true;
  } catch {
    return false;
  }
}

/** Helper: commit vazio rápido num repo já inicializado. */
function emptyCommit(repo) {
  execFileSync('git', ['-c', 'user.email=t@t', '-c', 'user.name=t',
    'commit', '-q', '--allow-empty', '-m', 'init'], { cwd: repo });
}

test('resolveProjectRoot: worktree ignora PRISMANAGE_ROOT contaminado do repo principal (#336)', () => {
  if (!hasGit()) return; // skip sem git

  // Repo principal com config (é o "projeto")
  const repo = tmpDir('root-wt-repo-');
  writeConfig(repo, {});
  execFileSync('git', ['init', '-q'], { cwd: repo });
  emptyCommit(repo);

  // Worktree DENTRO do repo (cenário real: worktrees/ide/, worktrees/agent-X/...)
  // git worktree add cria novo diretório ligado ao repo via .git file.
  const wt = nodePath.join(repo, 'worktrees', 'wt1');
  fsSync.mkdirSync(nodePath.dirname(wt), { recursive: true });
  execFileSync('git', ['worktree', 'add', '-q', wt], { cwd: repo });
  const wtChild = nodePath.join(wt, 'deep');
  fsSync.mkdirSync(wtChild, { recursive: true });

  try {
    withCleanEnv(() => {
      // PRISMANAGE_ROOT aponta pro repo principal — é isso que acontece quando
      // um agente herda a env do repo e roda numa worktree.
      process.env.PRISMANAGE_ROOT = repo;
      const resolved = resolveProjectRoot({ cwd: wtChild, force: true });
      // Espera: resolve pra worktree (git-toplevel da worktree), NÃO pro repo.
      assert.notEqual(resolved, repo,
        'PRISMANAGE_ROOT contaminado NÃO deve ser respeitado dentro de worktree');
      assert.equal(resolved, wt,
        'deve usar git-toplevel da worktree (raiz local)');
    });
  } finally {
    try { execFileSync('git', ['worktree', 'remove', '--force', wt], { cwd: repo }); } catch { /* cleanup best-effort */ }
    fsSync.rmSync(wt, { recursive: true, force: true });
    fsSync.rmSync(repo, { recursive: true, force: true });
  }
});

test('resolveProjectRoot: repo principal com PRISMANAGE_ROOT apontando pra ele mesmo mantém precedência da env', () => {
  if (!hasGit()) return;

  const repo = tmpDir('root-env-same-');
  writeConfig(repo, {});
  execFileSync('git', ['init', '-q'], { cwd: repo });
  emptyCommit(repo);
  const child = nodePath.join(repo, 'src', 'deep');
  fsSync.mkdirSync(child, { recursive: true });

  try {
    withCleanEnv(() => {
      // PRISMANAGE_ROOT = git-toplevel (mesmo path) → sem discrepância.
      // A env vence (precedência 1).
      process.env.PRISMANAGE_ROOT = repo;
      const resolved = resolveProjectRoot({ cwd: child, force: true });
      assert.equal(resolved, repo,
        'env alinhada com git-toplevel deve ser respeitada normalmente');
    });
  } finally {
    fsSync.rmSync(repo, { recursive: true, force: true });
  }
});

test('resolveProjectRoot: fora de git, PRISMANAGE_ROOT continua vencendo (sem regressão)', () => {
  // Garante que o fix #336 não quebra o comportamento legacy fora de git:
  // sem git repo, não há "git-toplevel" pra comparar, então env vence.
  const root = tmpDir('root-no-git-env-');
  const child = nodePath.join(root, 'sub');
  fsSync.mkdirSync(child, { recursive: true });
  writeConfig(root, {}); // teria walk-up, mas env deve vencer

  withCleanEnv(() => {
    process.env.PRISMANAGE_ROOT = root;
    assert.equal(resolveProjectRoot({ cwd: child, force: true }), root);
  });

  fsSync.rmSync(root, { recursive: true, force: true });
});
