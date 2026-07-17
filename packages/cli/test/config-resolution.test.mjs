/**
 * Testes herméticos da resolução de config (#10).
 *
 * Cobre:
 *   (a) Canônico: .prismanage/config.json carregado corretamente
 *   (b) Legado: manage.config.json na raiz — funciona E emite warn único
 *   (c) Ausente: retorna {} (fail-soft); _root definido
 *   (d) Precedência: canônico + legado existem → canônico vence; warn de duplicidade
 *   (e) _root correto para cada caso
 *   (f) 4 testes ambientais (auto-hospedagem): repo do CLI tem config real
 *
 * Cada caso usa fixture própria (tmp dir) — zero dependência de ambiente.
 * O env PRISMANAGE_ROOT é setado por caso para isolar o resolver.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fsSync from 'node:fs';
import os from 'node:os';
import nodePath from 'node:path';

import { fileURLToPath } from 'node:url';

import { resolveProjectRoot, resetProjectRootCache } from '../src/_engine/root.mjs';
import { loadManageConfig, invalidateManageConfig } from '../src/lib/manage-config.mjs';

// Raiz do repositório (2 níveis acima de packages/cli/test/).
// packages/cli/test/config-resolution.test.mjs → packages/cli/test → packages/cli → packages → repo-root
const TEST_FILE_DIR = nodePath.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = nodePath.resolve(TEST_FILE_DIR, '..', '..', '..');

// ── Helpers ──────────────────────────────────────────────────────────────────

/** tmp dir com realpath resolvido (evita mismatch de symlink no macOS). */
function tmpDir(prefix) {
  return fsSync.realpathSync(fsSync.mkdtempSync(nodePath.join(os.tmpdir(), prefix)));
}

/** Cria .prismanage/config.json no dir dado. */
function writeCanonical(dir, obj = {}) {
  const prismanageDir = nodePath.join(dir, '.prismanage');
  fsSync.mkdirSync(prismanageDir, { recursive: true });
  fsSync.writeFileSync(nodePath.join(prismanageDir, 'config.json'), JSON.stringify(obj), 'utf8');
}

/** Cria .prismanage/config.local.json no dir dado. */
function writeLocal(dir, obj = {}) {
  const prismanageDir = nodePath.join(dir, '.prismanage');
  fsSync.mkdirSync(prismanageDir, { recursive: true });
  fsSync.writeFileSync(nodePath.join(prismanageDir, 'config.local.json'), JSON.stringify(obj), 'utf8');
}

/** Cria manage.config.json (legado) no dir dado. */
function writeLegacy(dir, obj = {}) {
  fsSync.mkdirSync(dir, { recursive: true });
  fsSync.writeFileSync(nodePath.join(dir, 'manage.config.json'), JSON.stringify(obj), 'utf8');
}

/**
 * Isola env e memo ao redor de um caso.
 * Seta PRISMANAGE_ROOT para `root` se fornecido.
 */
function withIsolatedEnv(root, fn) {
  const originalRoot = process.env.PRISMANAGE_ROOT;
  resetProjectRootCache();
  invalidateManageConfig();
  if (root !== undefined) {
    process.env.PRISMANAGE_ROOT = root;
  } else {
    delete process.env.PRISMANAGE_ROOT;
  }
  try {
    return fn();
  } finally {
    if (originalRoot === undefined) delete process.env.PRISMANAGE_ROOT;
    else process.env.PRISMANAGE_ROOT = originalRoot;
    resetProjectRootCache();
    invalidateManageConfig();
  }
}

// ── (a) Canônico: .prismanage/config.json ────────────────────────────────────

test('config-resolution: (a) canônico — .prismanage/config.json carregado', () => {
  const dir = tmpDir('cfg-canonical-');
  try {
    writeCanonical(dir, { repo: { owner: 'acme', name: 'myrepo' }, site: { name: 'ACME' } });

    withIsolatedEnv(dir, () => {
      const cfg = loadManageConfig();
      assert.equal(cfg.repo?.owner, 'acme', 'owner deve vir do config canônico');
      assert.equal(cfg.repo?.name, 'myrepo', 'name deve vir do config canônico');
      assert.equal(cfg.site?.name, 'ACME', 'site.name deve vir do config canônico');
    });
  } finally {
    fsSync.rmSync(dir, { recursive: true, force: true });
  }
});

// ── (b) Legado: manage.config.json — funciona + warn ─────────────────────────

test('config-resolution: (b) legado — manage.config.json funciona e emite warn', () => {
  const dir = tmpDir('cfg-legacy-');
  try {
    writeLegacy(dir, { repo: { owner: 'legacy', name: 'oldrepo' } });

    withIsolatedEnv(dir, () => {
      const warnings = [];
      const origWarn = console.warn;
      console.warn = (...a) => warnings.push(a.join(' '));
      try {
        const cfg = loadManageConfig();
        assert.equal(cfg.repo?.owner, 'legacy', 'owner deve vir do legado');
        assert.equal(cfg.repo?.name, 'oldrepo', 'name deve vir do legado');
        // warn emitido pelo loader legado
        const warned = warnings.some(w => /config legada/i.test(w) || /manage\.config\.json/i.test(w));
        assert.ok(warned, 'deve emitir warn de config legada');
      } finally {
        console.warn = origWarn;
      }
    });
  } finally {
    fsSync.rmSync(dir, { recursive: true, force: true });
  }
});

test('config-resolution: (b.2) warn legado emitido apenas 1x por processo (idempotência)', () => {
  const dir = tmpDir('cfg-legacy-once-');
  try {
    writeLegacy(dir, { repo: { owner: 'x', name: 'y' } });

    withIsolatedEnv(dir, () => {
      const warnings = [];
      const origWarn = console.warn;
      console.warn = (...a) => warnings.push(a.join(' '));
      try {
        loadManageConfig();
        loadManageConfig(); // segunda chamada — cache hit; warn não deve duplicar
        const legacyWarns = warnings.filter(w => /config legada/i.test(w) || /migrate-config/i.test(w));
        assert.ok(legacyWarns.length <= 1, `warn legado deve aparecer no máximo 1x (apareceu ${legacyWarns.length}x)`);
      } finally {
        console.warn = origWarn;
      }
    });
  } finally {
    fsSync.rmSync(dir, { recursive: true, force: true });
  }
});

// ── (c) Ausente: fail-soft → {} + _root definido ─────────────────────────────

test('config-resolution: (c) ausente — retorna {} sem lançar; _root definido', () => {
  const dir = tmpDir('cfg-absent-');
  try {
    // dir vazio — sem nenhum config

    withIsolatedEnv(dir, () => {
      let cfg;
      assert.doesNotThrow(() => { cfg = loadManageConfig(); });
      assert.ok(cfg && typeof cfg === 'object', 'deve retornar objeto');
      assert.ok(typeof cfg._root === 'string' && nodePath.isAbsolute(cfg._root),
        '_root deve ser caminho absoluto mesmo quando ausente');
    });
  } finally {
    fsSync.rmSync(dir, { recursive: true, force: true });
  }
});

// ── (d) Precedência: canônico vence legado ────────────────────────────────────

test('config-resolution: (d) precedência — canônico vence quando ambos existem', () => {
  const dir = tmpDir('cfg-precedence-');
  try {
    writeCanonical(dir, { repo: { owner: 'canonical-owner', name: 'canonical-repo' } });
    writeLegacy(dir, { repo: { owner: 'legacy-owner', name: 'legacy-repo' } });

    withIsolatedEnv(dir, () => {
      const warnings = [];
      const origWarn = console.warn;
      console.warn = (...a) => warnings.push(a.join(' '));
      try {
        const cfg = loadManageConfig();
        assert.equal(cfg.repo?.owner, 'canonical-owner', 'canônico deve vencer o legado');
        assert.equal(cfg.repo?.name, 'canonical-repo', 'canônico deve vencer o legado');
        // Quando canônico existe, NÃO emite warn de legado (legado não é lido)
        const legacyWarn = warnings.some(w => /config legada/i.test(w));
        assert.equal(legacyWarn, false, 'NÃO deve emitir warn de legado quando canônico existe');
      } finally {
        console.warn = origWarn;
      }
    });
  } finally {
    fsSync.rmSync(dir, { recursive: true, force: true });
  }
});

// ── (e) _root correto para cada caso ─────────────────────────────────────────

test('config-resolution: (e.1) _root canônico = dir pai de .prismanage/', () => {
  const dir = tmpDir('cfg-root-canonical-');
  try {
    writeCanonical(dir, { repo: { owner: 'a', name: 'b' } });

    withIsolatedEnv(dir, () => {
      const cfg = loadManageConfig();
      // .prismanage/config.json → dirname(dirname(path)) = dir
      assert.equal(
        nodePath.resolve(cfg._root),
        nodePath.resolve(dir),
        '_root canônico deve ser o dir do projeto (pai de .prismanage/)'
      );
    });
  } finally {
    fsSync.rmSync(dir, { recursive: true, force: true });
  }
});

test('config-resolution: (e.2) _root legado = dir do manage.config.json', () => {
  const dir = tmpDir('cfg-root-legacy-');
  try {
    writeLegacy(dir, { repo: { owner: 'a', name: 'b' } });

    withIsolatedEnv(dir, () => {
      const origWarn = console.warn;
      console.warn = () => {};
      try {
        const cfg = loadManageConfig();
        assert.equal(
          nodePath.resolve(cfg._root),
          nodePath.resolve(dir),
          '_root legado deve ser o dir do manage.config.json'
        );
      } finally {
        console.warn = origWarn;
      }
    });
  } finally {
    fsSync.rmSync(dir, { recursive: true, force: true });
  }
});

// ── (f) 4 testes ambientais: auto-hospedagem do repo do CLI ──────────────────

// O repo do CLI tem .prismanage/config.json com owner=matheusmaiberg name=prismanage.ai.
// Estes testes validam que o CLI consegue se auto-hospedar (os 4 testes ambientais
// da issue #3 que falhavam porque o repo não tinha config).
//
// NOTA: os testes setam PRISMANAGE_ROOT=REPO_ROOT para simular o comportamento
// do bin (que seta PRISMANAGE_ROOT antes de qualquer import), evitando que o
// walk-up pare no manage.config.json de packages/cli (template de dev, owner=OWNER).

test('config-resolution: (f.1) auto-hospedagem — repo do CLI tem config real com owner/name preenchidos', () => {
  // Usa REPO_ROOT como PRISMANAGE_ROOT — mesmo que o bin faz em produção.
  withIsolatedEnv(REPO_ROOT, () => {
    const cfg = loadManageConfig();
    // _root sempre definido
    assert.ok(typeof cfg._root === 'string' && nodePath.isAbsolute(cfg._root),
      'auto-hospedagem: _root deve ser caminho absoluto');
    // A config do CLI DEVE ter repo.owner e repo.name reais (não placeholder, não vazio)
    assert.ok(cfg.repo && typeof cfg.repo === 'object',
      'auto-hospedagem: cfg.repo deve existir (o CLI tem .prismanage/config.json)');
    assert.equal(cfg.repo.owner, 'matheusmaiberg',
      'auto-hospedagem: repo.owner deve ser "matheusmaiberg"');
    assert.equal(cfg.repo.name, 'prismanage.ai',
      'auto-hospedagem: repo.name deve ser "prismanage.ai"');
  });
});

test('config-resolution: (f.2) auto-hospedagem — owner/name não são placeholder nem vazio', () => {
  withIsolatedEnv(REPO_ROOT, () => {
    const cfg = loadManageConfig();
    // Assere INCONDICIONALMENTE — a config real do CLI existe.
    assert.ok(cfg.repo, 'cfg.repo deve existir no repo do CLI');
    const owner = cfg.repo.owner ?? '';
    const name  = cfg.repo.name  ?? '';
    assert.ok(owner !== '' && owner !== 'OWNER' && owner !== 'SEU-OWNER',
      `repo.owner não deve ser placeholder vazio (atual: "${owner}")`);
    assert.ok(name !== '' && name !== 'REPO' && name !== 'seu-repo',
      `repo.name não deve ser placeholder vazio (atual: "${name}")`);
  });
});

test('config-resolution: (f.3) auto-hospedagem — resolveProjectRoot() acha o root do monorepo', () => {
  withIsolatedEnv(REPO_ROOT, () => {
    let root;
    assert.doesNotThrow(() => { root = resolveProjectRoot({ force: true }); });
    assert.ok(typeof root === 'string' && nodePath.isAbsolute(root),
      'resolveProjectRoot deve retornar caminho absoluto');
    // O root DEVE conter .prismanage/config.json (a auto-hospedagem depende disso)
    const hasCanonical = fsSync.existsSync(nodePath.join(root, '.prismanage', 'config.json'));
    assert.ok(hasCanonical,
      `root "${root}" deve conter .prismanage/config.json (auto-hospedagem do CLI)`);
  });
});

test('config-resolution: (f.4) auto-hospedagem — canônico carregado; owner=matheusmaiberg name=prismanage.ai', () => {
  withIsolatedEnv(REPO_ROOT, () => {
    const root = resolveProjectRoot({ force: true });
    // O canônico deve existir no repo do CLI.
    const hasCanonical = fsSync.existsSync(nodePath.join(root, '.prismanage', 'config.json'));
    assert.ok(hasCanonical, `repo do CLI deve ter .prismanage/config.json (root: ${root})`);
    // E os dados reais devem ser carregados corretamente.
    const cfg = loadManageConfig();
    assert.equal(cfg.repo?.owner, 'matheusmaiberg',
      'quando canônico existe, deve carregar owner=matheusmaiberg');
    assert.equal(cfg.repo?.name, 'prismanage.ai',
      'quando canônico existe, deve carregar name=prismanage.ai');
  });
});

// ── (g) config.local.json — merge profundo determinístico ────────────────────

test('config-resolution: (g.1) local — objeto aninhado mescla recursivamente com base', () => {
  const dir = tmpDir('cfg-local-merge-obj-');
  try {
    writeCanonical(dir, {
      repo: { owner: 'team-owner', name: 'team-repo' },
      agents: { worktreesDir: 'worktrees', integrationBranch: 'master' },
    });
    writeLocal(dir, {
      agents: { integrationBranch: 'feat/local-test' },
    });

    withIsolatedEnv(dir, () => {
      const cfg = loadManageConfig();
      // repo vem da base (não tocado pelo local)
      assert.equal(cfg.repo?.owner, 'team-owner', 'repo.owner da base deve ser preservado');
      assert.equal(cfg.repo?.name, 'team-repo', 'repo.name da base deve ser preservado');
      // agents mescla: worktreesDir da base, integrationBranch do local
      assert.equal(cfg.agents?.worktreesDir, 'worktrees', 'agents.worktreesDir da base deve ser preservado');
      assert.equal(cfg.agents?.integrationBranch, 'feat/local-test', 'agents.integrationBranch do local deve vencer');
    });
  } finally {
    fsSync.rmSync(dir, { recursive: true, force: true });
  }
});

test('config-resolution: (g.2) local — array substitui (nunca concatena)', () => {
  const dir = tmpDir('cfg-local-array-');
  try {
    writeCanonical(dir, { locales: ['pt-br', 'en'], site: { name: 'Base' } });
    writeLocal(dir, { locales: ['en-us'] });

    withIsolatedEnv(dir, () => {
      const cfg = loadManageConfig();
      assert.deepEqual(cfg.locales, ['en-us'], 'array do local deve SUBSTITUIR (não concatenar) o da base');
      assert.equal(cfg.site?.name, 'Base', 'campo não tocado pelo local deve ser preservado');
    });
  } finally {
    fsSync.rmSync(dir, { recursive: true, force: true });
  }
});

test('config-resolution: (g.3) local — escalar substitui escalar da base', () => {
  const dir = tmpDir('cfg-local-scalar-');
  try {
    writeCanonical(dir, { baseUrl: 'https://prod.example.com', repo: { owner: 'team', name: 'repo' } });
    writeLocal(dir, { baseUrl: 'http://localhost:3000' });

    withIsolatedEnv(dir, () => {
      const cfg = loadManageConfig();
      assert.equal(cfg.baseUrl, 'http://localhost:3000', 'escalar do local deve substituir o da base');
      assert.equal(cfg.repo?.owner, 'team', 'campo não tocado deve ser preservado');
    });
  } finally {
    fsSync.rmSync(dir, { recursive: true, force: true });
  }
});

test('config-resolution: (g.4) apenas local (sem base) — funciona com warn', () => {
  const dir = tmpDir('cfg-local-only-');
  try {
    // Cria só o local, sem config.json
    writeLocal(dir, { repo: { owner: 'local-only', name: 'my-fork' } });

    withIsolatedEnv(dir, () => {
      const warnings = [];
      const origWarn = console.warn;
      console.warn = (...a) => warnings.push(a.join(' '));
      try {
        let cfg;
        assert.doesNotThrow(() => { cfg = loadManageConfig(); }, 'deve não lançar quando só o local existe');
        assert.equal(cfg.repo?.owner, 'local-only', 'repo.owner do local deve estar presente');
        assert.equal(cfg.repo?.name, 'my-fork', 'repo.name do local deve estar presente');
        // Deve emitir warn sobre base ausente
        const warned = warnings.some(w => /config\.local/i.test(w) || /config base/i.test(w) || /sem config base/i.test(w));
        assert.ok(warned, 'deve emitir warn "config.local sem config base"');
      } finally {
        console.warn = origWarn;
      }
    });
  } finally {
    fsSync.rmSync(dir, { recursive: true, force: true });
  }
});

test('config-resolution: (g.5) apenas base (sem local) — comportamento idêntico ao anterior', () => {
  const dir = tmpDir('cfg-base-only-');
  try {
    writeCanonical(dir, { repo: { owner: 'base-only', name: 'base-repo' }, baseUrl: 'https://base.example.com' });

    withIsolatedEnv(dir, () => {
      const cfg = loadManageConfig();
      assert.equal(cfg.repo?.owner, 'base-only', 'owner da base sem local');
      assert.equal(cfg.baseUrl, 'https://base.example.com', 'baseUrl da base sem local');
    });
  } finally {
    fsSync.rmSync(dir, { recursive: true, force: true });
  }
});

test('config-resolution: (g.6) _root sempre derivado da base, nunca do local', () => {
  const dir = tmpDir('cfg-root-local-');
  try {
    writeCanonical(dir, { repo: { owner: 'a', name: 'b' } });
    writeLocal(dir, { agents: { worktreesDir: '/tmp/local' } });

    withIsolatedEnv(dir, () => {
      const cfg = loadManageConfig();
      assert.equal(
        nodePath.resolve(cfg._root),
        nodePath.resolve(dir),
        '_root deve ser o dir do projeto (pai de .prismanage/), não sobrescrito pelo local'
      );
    });
  } finally {
    fsSync.rmSync(dir, { recursive: true, force: true });
  }
});

// ── (h) fixture de legado versionado — test/fixtures/legacy-config.json ────────
// (#170): o antigo packages/cli/manage.config.json (template de dev, owner=OWNER)
// vivia no caminho de walk-up e capturava a resolução de root quando node --test
// rodava de packages/cli/ com PRISMANAGE_ROOT unset — disparando um warn falso de
// "config legada". Foi movido para test/fixtures/legacy-config.json (fora do
// walk-up de runtime). Estes testes dão propósito ao fixture: ele é a referência
// versionada de "config legada válida", usada aqui para exercitar o caminho legado
// do resolver de forma isolada (sem depender do fixture estar em packages/cli/).

const LEGACY_FIXTURE = nodePath.join(TEST_FILE_DIR, 'fixtures', 'legacy-config.json');

test('config-resolution: (h.1) fixture legado versionado existe e é um JSON de dev (owner=OWNER)', () => {
  assert.ok(fsSync.existsSync(LEGACY_FIXTURE),
    'test/fixtures/legacy-config.json deve existir (referência de config legada pós-#170)');
  const parsed = JSON.parse(fsSync.readFileSync(LEGACY_FIXTURE, 'utf8'));
  assert.ok(parsed && typeof parsed === 'object', 'fixture legado deve ser um objeto JSON');
  // É o antigo "template de dev": owner/name são placeholders, não config de produção.
  assert.equal(parsed.repo?.owner, 'OWNER', 'fixture legado mantém o placeholder OWNER');
  assert.equal(parsed.repo?.name, 'REPO', 'fixture legado mantém o placeholder REPO');
});

test('config-resolution: (h.2) fixture legado, copiado para um root isolado, aciona o caminho legado (+ warn)', () => {
  const dir = tmpDir('cfg-fixture-legacy-');
  try {
    // Copia o fixture versionado como manage.config.json num root isolado —
    // simula um projeto consumidor que ainda usa o layout legado.
    const legacy = JSON.parse(fsSync.readFileSync(LEGACY_FIXTURE, 'utf8'));
    writeLegacy(dir, legacy);

    withIsolatedEnv(dir, () => {
      const warnings = [];
      const origWarn = console.warn;
      console.warn = (...a) => warnings.push(a.join(' '));
      try {
        const cfg = loadManageConfig();
        // Conteúdo do fixture é carregado pelo caminho legado.
        assert.equal(cfg.repo?.owner, 'OWNER', 'owner do fixture legado deve ser carregado');
        assert.equal(cfg.repo?.name, 'REPO', 'name do fixture legado deve ser carregado');
        // _root legado = dir onde o manage.config.json foi posto.
        assert.equal(nodePath.resolve(cfg._root), nodePath.resolve(dir),
          '_root legado deve ser o dir do manage.config.json copiado do fixture');
        // Caminho legado sempre avisa (1x).
        const warned = warnings.some((w) => /config legada/i.test(w) || /migrate-config/i.test(w));
        assert.ok(warned, 'deve emitir warn de config legada ao usar o fixture');
      } finally {
        console.warn = origWarn;
      }
    });
  } finally {
    fsSync.rmSync(dir, { recursive: true, force: true });
  }
});
