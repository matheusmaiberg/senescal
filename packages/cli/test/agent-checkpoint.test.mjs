/**
 * test/agent-checkpoint.test.mjs — agent/lib/checkpoint.mjs (TG-01, issue #175)
 *
 * Cobre:
 * - Reuso de `validateSpokeName` (DRY — espelha os mesmos casos de mailbox).
 * - Normalização de número de issue (175 / '175' / '#175' válido; 'abc' lança).
 * - `writeCheckpoint`: cria o arquivo no formato esperado (header, `atualizado:`
 *   ISO, seções fixas na ordem canônica) e devolve o caminho absoluto.
 * - `readCheckpoint`: leitura PURA — `null` se faltar o arquivo, SEM criar nada
 *   (AX-003, first-run sem efeito colateral).
 * - `writeCheckpoint` SUBSTITUI o arquivo (snapshot, não append) — segunda
 *   chamada com dados diferentes deixa o arquivo com os últimos dados, sem
 *   misturar com os anteriores.
 * - `listCheckpoints`: lista os números de issue em ordem crescente; dir
 *   inexistente devolve `[]`.
 * - `latestCheckpoint`: seleciona por `atualizado:` (timestamp), NÃO por número
 *   de issue — uma issue antiga tocada depois ganha.
 * - Âncora na worktree PRINCIPAL (mesmo racional de RAD-002): arquivo escrito
 *   "de dentro" de uma worktree vinculada aparece na principal.
 *
 * Usa repositórios git TEMPORÁRIOS reais (offline).
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fsSync from 'node:fs';
import os from 'node:os';
import nodePath from 'node:path';

import {
  checkpointsDir,
  checkpointPath,
  writeCheckpoint,
  readCheckpoint,
  listCheckpoints,
  latestCheckpoint,
} from '../src/agent/lib/checkpoint.mjs';
import { worktreePath, registrySet } from '../src/agent/lib/worktree.mjs';
import { validateSpokeName } from '../src/agent/lib/mailbox.mjs';
import { git } from '../src/lib/git.mjs';

const noopLog = { info() {}, warn() {}, error() {}, success() {}, debug() {} };

function tmpDir(prefix) {
  return fsSync.mkdtempSync(nodePath.join(os.tmpdir(), prefix));
}

function initRepo(dir) {
  git(['init', '-q'], { cwd: dir });
  git(['config', 'user.email', 'test@example.com'], { cwd: dir });
  git(['config', 'user.name', 'Test'], { cwd: dir });
  git(['config', 'commit.gpgsign', 'false'], { cwd: dir });
}

function repoOnMaster(prefix) {
  const root = tmpDir(prefix);
  initRepo(root);
  git(['checkout', '-q', '-b', 'master'], { cwd: root, allowFail: true });
  fsSync.writeFileSync(nodePath.join(root, 'a.txt'), 'hello', 'utf8');
  git(['add', 'a.txt'], { cwd: root });
  git(['commit', '-q', '-m', 'init'], { cwd: root });
  return root;
}

function makeCtx({ root, config = {} }) {
  return { log: noopLog, paths: { root }, config, args: { positional: [], flags: {}, dryRun: false } };
}

// ─── Reuso DRY de validateSpokeName (importado de mailbox.mjs) ────────────────

test('validateSpokeName: vazio/undefined -> mensagem de erro', () => {
  assert.ok(validateSpokeName(''));
  assert.ok(validateSpokeName(undefined));
});

test('validateSpokeName: maiúscula/espaço/underscore -> inválido', () => {
  assert.ok(validateSpokeName('PR-Reviewer'));
  assert.ok(validateSpokeName('pr reviewer'));
  assert.ok(validateSpokeName('pr_reviewer'));
});

test('validateSpokeName: kebab-case minúsculo -> válido (null)', () => {
  assert.equal(validateSpokeName('pr-reviewer'), null);
  assert.equal(validateSpokeName('implementor'), null);
});

// ─── checkpointPath / normalização de issue ──────────────────────────────────

test('checkpointPath: aceita 175, "175" e "#175" (mesmo caminho)', () => {
  const root = repoOnMaster('ckpt-path-num-');
  try {
    const ctx = makeCtx({ root });
    const a = checkpointPath(ctx, 'implementor', 175);
    const b = checkpointPath(ctx, 'implementor', '175');
    const c = checkpointPath(ctx, 'implementor', '#175');
    assert.equal(a, b);
    assert.equal(a, c);
    assert.ok(a.endsWith('implementor-context-175.md'));
  } finally {
    fsSync.rmSync(root, { recursive: true, force: true });
  }
});

test('checkpointPath: número inválido lança', () => {
  const root = repoOnMaster('ckpt-path-invalid-');
  try {
    const ctx = makeCtx({ root });
    assert.throws(() => checkpointPath(ctx, 'implementor', 'abc'));
    assert.throws(() => checkpointPath(ctx, 'implementor', 0));
    assert.throws(() => checkpointPath(ctx, 'implementor', -5));
    assert.throws(() => checkpointPath(ctx, 'implementor', null));
  } finally {
    fsSync.rmSync(root, { recursive: true, force: true });
  }
});

test('checkpointPath: spoke inválido lança (impede path traversal via filename)', () => {
  const root = repoOnMaster('ckpt-path-bad-spoke-');
  try {
    const ctx = makeCtx({ root });
    assert.throws(() => checkpointPath(ctx, 'PR Reviewer', 175));
    assert.throws(() => checkpointPath(ctx, '../etc/passwd', 175));
  } finally {
    fsSync.rmSync(root, { recursive: true, force: true });
  }
});

// ─── writeCheckpoint: formato ────────────────────────────────────────────────

test('writeCheckpoint: cria arquivo com header + atualizado ISO + seções fixas', () => {
  const root = repoOnMaster('ckpt-write-format-');
  try {
    const ctx = makeCtx({ root });
    const file = writeCheckpoint(ctx, 'implementor', 175, {
      pipelineState: 'implementing',
      filesTouched: ['a.mjs', 'b.mjs'],
      decisions: 'usar adapter puro',
      nextAction: 'rodar testes',
      mailboxPending: '(nenhuma mensagem pendente)',
    });
    assert.ok(fsSync.existsSync(file));

    const raw = fsSync.readFileSync(file, 'utf-8');
    assert.match(raw, /^# Checkpoint — implementor — issue #175\n/);
    assert.match(raw, /^atualizado: (.+)$/m);

    // timestamp ISO parseável
    const ts = raw.match(/^atualizado: (.+)$/m)[1].trim();
    assert.ok(!Number.isNaN(Date.parse(ts)), 'atualizado: deve ser ISO parseável');

    // seções fixas na ordem canônica
    const headings = ['Estado pipeline', 'Arquivos tocados', 'Decisões relevantes', 'Próxima ação', 'Mailbox pendente'];
    let last = -1;
    for (const h of headings) {
      const idx = raw.indexOf(`## ${h}`);
      assert.ok(idx > 0, `seção "${h}" deve existir`);
      assert.ok(idx > last, `seção "${h}" deve vir depois da anterior (ordem canônica)`);
      last = idx;
    }

    // conteúdo de cada seção
    assert.match(raw, /## Estado pipeline\s*\nimplementing/);
    assert.match(raw, /## Arquivos tocados\s*\n- a\.mjs\n- b\.mjs/);
    assert.match(raw, /## Decisões relevantes\s*\nusar adapter puro/);
    assert.match(raw, /## Próxima ação\s*\nrodar testes/);
    assert.match(raw, /## Mailbox pendente\s*\n\(nenhuma mensagem pendente\)/);
  } finally {
    fsSync.rmSync(root, { recursive: true, force: true });
  }
});

test('writeCheckpoint: devolve caminho absoluto igual a checkpointPath', () => {
  const root = repoOnMaster('ckpt-write-path-');
  try {
    const ctx = makeCtx({ root });
    const file = writeCheckpoint(ctx, 'implementor', 175, {});
    assert.equal(nodePath.resolve(file), nodePath.resolve(checkpointPath(ctx, 'implementor', 175)));
  } finally {
    fsSync.rmSync(root, { recursive: true, force: true });
  }
});

test('writeCheckpoint: cria o diretório .prismanage/agent-comms/ se faltar', () => {
  const root = repoOnMaster('ckpt-mkdir-');
  try {
    const ctx = makeCtx({ root });
    const dir = checkpointsDir(ctx);
    assert.ok(!fsSync.existsSync(dir));
    writeCheckpoint(ctx, 'implementor', 175, {});
    assert.ok(fsSync.existsSync(dir));
  } finally {
    fsSync.rmSync(root, { recursive: true, force: true });
  }
});

// ─── readCheckpoint: leitura PURA (AX-003) ───────────────────────────────────

test('readCheckpoint: null quando o arquivo não existe, SEM criar nada (first-run purity)', () => {
  const root = repoOnMaster('ckpt-read-pure-');
  try {
    const ctx = makeCtx({ root });
    const file = checkpointPath(ctx, 'implementor', 175);

    assert.equal(readCheckpoint(ctx, 'implementor', 175), null);

    // nenhuma escrita como efeito colateral da leitura
    assert.ok(!fsSync.existsSync(file));
    assert.ok(!fsSync.existsSync(checkpointsDir(ctx)));
  } finally {
    fsSync.rmSync(root, { recursive: true, force: true });
  }
});

test('readCheckpoint: round-trip devolve as seções gravadas', () => {
  const root = repoOnMaster('ckpt-read-roundtrip-');
  try {
    const ctx = makeCtx({ root });
    writeCheckpoint(ctx, 'implementor', 175, {
      pipelineState: 'review',
      filesTouched: ['x.mjs', 'y.mjs'],
      decisions: 'decisão A',
      nextAction: 'abrir PR',
      mailboxPending: '- [ts] orquestrador (task): fazer X',
    });
    const cp = readCheckpoint(ctx, 'implementor', 175);
    assert.ok(cp);
    assert.ok(cp.updated);
    assert.ok(!Number.isNaN(Date.parse(cp.updated)));
    assert.equal(cp.sections.pipelineState, 'review');
    assert.match(cp.sections.filesTouched, /- x\.mjs\n- y\.mjs/);
    assert.equal(cp.sections.decisions, 'decisão A');
    assert.equal(cp.sections.nextAction, 'abrir PR');
    assert.match(cp.sections.mailboxPending, /- \[ts\] orquestrador \(task\): fazer X/);
  } finally {
    fsSync.rmSync(root, { recursive: true, force: true });
  }
});

test('readCheckpoint: seção omitida na escrita devolve string vazia', () => {
  const root = repoOnMaster('ckpt-read-missing-section-');
  try {
    const ctx = makeCtx({ root });
    writeCheckpoint(ctx, 'implementor', 175, { pipelineState: 'implementing' });
    const cp = readCheckpoint(ctx, 'implementor', 175);
    assert.equal(cp.sections.pipelineState, 'implementing');
    assert.equal(cp.sections.decisions, '');
    assert.equal(cp.sections.nextAction, '');
  } finally {
    fsSync.rmSync(root, { recursive: true, force: true });
  }
});

// ─── Round-trip com heading embutido no corpo (review c1, E1) ───────────────

test('round-trip: corpo com "## <heading canônico>" embutido NÃO trunca nem vaza entre seções', () => {
  const root = repoOnMaster('ckpt-embedded-heading-');
  try {
    const ctx = makeCtx({ root });
    const decisions = 'linha 1\n## Próxima ação\nconteudo que era perdido\nlinha final';
    writeCheckpoint(ctx, 'implementor', 175, {
      decisions,
      nextAction: 'a próxima ação DE VERDADE',
    });

    const cp = readCheckpoint(ctx, 'implementor', 175);
    assert.equal(cp.sections.decisions, decisions, 'decisions volta ÍNTEGRA (nada perdido)');
    assert.equal(cp.sections.nextAction, 'a próxima ação DE VERDADE', 'seção vizinha não é poluída');
  } finally {
    fsSync.rmSync(root, { recursive: true, force: true });
  }
});

test('round-trip: "### subheading" e "## qualquer" embutidos também sobrevivem', () => {
  const root = repoOnMaster('ckpt-embedded-h3-');
  try {
    const ctx = makeCtx({ root });
    const decisions = '### Sub-decisão\ntexto\n## Um heading qualquer\nmais texto';
    const nextAction = '## Estado pipeline\nfingindo ser outra seção';
    writeCheckpoint(ctx, 'implementor', 175, { decisions, nextAction, pipelineState: 'review' });

    const cp = readCheckpoint(ctx, 'implementor', 175);
    assert.equal(cp.sections.decisions, decisions);
    assert.equal(cp.sections.nextAction, nextAction);
    assert.equal(cp.sections.pipelineState, 'review', 'a seção real não é sobrescrita pela linha injetada');
  } finally {
    fsSync.rmSync(root, { recursive: true, force: true });
  }
});

test('round-trip: linha já escapada "\\## x" no corpo volta idêntica (nesting de escape)', () => {
  const root = repoOnMaster('ckpt-escaped-nesting-');
  try {
    const ctx = makeCtx({ root });
    const decisions = '\\## já escapado pelo usuário\nnormal';
    writeCheckpoint(ctx, 'implementor', 175, { decisions });
    const cp = readCheckpoint(ctx, 'implementor', 175);
    assert.equal(cp.sections.decisions, decisions);
  } finally {
    fsSync.rmSync(root, { recursive: true, force: true });
  }
});

test('round-trip: "## " embutido em mailboxPending não vira fronteira de seção', () => {
  const root = repoOnMaster('ckpt-embedded-mailbox-');
  try {
    const ctx = makeCtx({ root });
    const mailboxPending = '- [ts] x (task): contexto\n## Decisões relevantes\nfalso corpo';
    writeCheckpoint(ctx, 'implementor', 175, {
      filesTouched: ['a.mjs', 'b.mjs'],
      decisions: 'a decisão real',
      mailboxPending,
    });
    const cp = readCheckpoint(ctx, 'implementor', 175);
    assert.match(cp.sections.filesTouched, /- a\.mjs\n- b\.mjs/);
    assert.equal(cp.sections.decisions, 'a decisão real', 'seção real intacta');
    assert.equal(cp.sections.mailboxPending, mailboxPending);
  } finally {
    fsSync.rmSync(root, { recursive: true, force: true });
  }
});

// ─── writeCheckpoint substitui (não append) ─────────────────────────────────

test('writeCheckpoint: segunda chamada SUBSTITUI o arquivo (snapshot, não log)', () => {
  const root = repoOnMaster('ckpt-replace-');
  try {
    const ctx = makeCtx({ root });
    writeCheckpoint(ctx, 'implementor', 175, {
      pipelineState: 'implementing',
      decisions: 'decisão antiga',
    });
    writeCheckpoint(ctx, 'implementor', 175, {
      pipelineState: 'review',
      decisions: 'decisão nova',
    });

    const raw = fsSync.readFileSync(checkpointPath(ctx, 'implementor', 175), 'utf-8');
    assert.doesNotMatch(raw, /decisão antiga/);
    assert.match(raw, /decisão nova/);
    assert.doesNotMatch(raw, /implementing/);
    assert.match(raw, /review/);

    // só 1 header de seção "Estado pipeline" — não duplicou
    assert.equal((raw.match(/## Estado pipeline/g) || []).length, 1);
  } finally {
    fsSync.rmSync(root, { recursive: true, force: true });
  }
});

// ─── listCheckpoints ─────────────────────────────────────────────────────────

test('listCheckpoints: [] quando diretório não existe', () => {
  const root = repoOnMaster('ckpt-list-absent-');
  try {
    const ctx = makeCtx({ root });
    assert.deepEqual(listCheckpoints(ctx, 'implementor'), []);
  } finally {
    fsSync.rmSync(root, { recursive: true, force: true });
  }
});

test('listCheckpoints: números em ordem crescente (não ordem de criação)', () => {
  const root = repoOnMaster('ckpt-list-sorted-');
  try {
    const ctx = makeCtx({ root });
    writeCheckpoint(ctx, 'implementor', 200, {});
    writeCheckpoint(ctx, 'implementor', 50, {});
    writeCheckpoint(ctx, 'implementor', 175, {});
    assert.deepEqual(listCheckpoints(ctx, 'implementor'), [50, 175, 200]);
  } finally {
    fsSync.rmSync(root, { recursive: true, force: true });
  }
});

test('listCheckpoints: não cruza spokes (só arquivos do spoke passado)', () => {
  const root = repoOnMaster('ckpt-list-by-spoke-');
  try {
    const ctx = makeCtx({ root });
    writeCheckpoint(ctx, 'implementor', 175, {});
    writeCheckpoint(ctx, 'pr-reviewer', 999, {});
    assert.deepEqual(listCheckpoints(ctx, 'implementor'), [175]);
    assert.deepEqual(listCheckpoints(ctx, 'pr-reviewer'), [999]);
  } finally {
    fsSync.rmSync(root, { recursive: true, force: true });
  }
});

// ─── latestCheckpoint ────────────────────────────────────────────────────────

test('latestCheckpoint: null quando não há checkpoints', () => {
  const root = repoOnMaster('ckpt-latest-none-');
  try {
    const ctx = makeCtx({ root });
    assert.equal(latestCheckpoint(ctx, 'implementor'), null);
  } finally {
    fsSync.rmSync(root, { recursive: true, force: true });
  }
});

test('latestCheckpoint: seleciona por timestamp atualizado:, não por número de issue', () => {
  const root = repoOnMaster('ckpt-latest-ts-');
  try {
    const ctx = makeCtx({ root });
    writeCheckpoint(ctx, 'implementor', 200, { decisions: 'old' });
    writeCheckpoint(ctx, 'implementor', 100, { decisions: 'new' });

    // FORJA o timestamp do #200 para o passado (review c1, I2): sem isso, um
    // empate de milissegundo deixaria o assert passar pela ordem de iteração,
    // não pelo critério de timestamp — o teste não provaria nada.
    const file200 = checkpointPath(ctx, 'implementor', 200);
    const raw200 = fsSync.readFileSync(file200, 'utf-8');
    fsSync.writeFileSync(
      file200,
      raw200.replace(/^atualizado: .+$/m, 'atualizado: 2000-01-01T00:00:00.000Z'),
      'utf-8',
    );

    const latest = latestCheckpoint(ctx, 'implementor');
    assert.ok(latest);
    assert.equal(latest.issue, 100, 'latest é o de timestamp mais novo, não o de maior número');
    assert.equal(latest.sections.decisions, 'new');

    const cp200 = readCheckpoint(ctx, 'implementor', 200);
    assert.ok(cp200.updated < latest.updated, 'o #200 forjado é estritamente mais antigo');
  } finally {
    fsSync.rmSync(root, { recursive: true, force: true });
  }
});

test('latestCheckpoint: empate de timestamp desempate é determinístico (não lança)', () => {
  const root = repoOnMaster('ckpt-latest-tie-');
  try {
    const ctx = makeCtx({ root });
    writeCheckpoint(ctx, 'implementor', 100, {});
    writeCheckpoint(ctx, 'implementor', 200, {});
    const latest = latestCheckpoint(ctx, 'implementor');
    assert.ok(latest);
    assert.ok([100, 200].includes(latest.issue));
  } finally {
    fsSync.rmSync(root, { recursive: true, force: true });
  }
});

// ─── Âncora na worktree PRINCIPAL (mesmo racional de RAD-002) ───────────────

test('checkpointsDir: de dentro de uma worktree vinculada, resolve para a mesma pasta da principal', () => {
  const root = repoOnMaster('ckpt-anchor-');
  try {
    const mainCtx = makeCtx({ root });
    git(['branch', '-q', 'agent/spoke-test'], { cwd: root });
    git(['worktree', 'add', '-q', worktreePath(mainCtx, 'spoke-test'), 'agent/spoke-test'], { cwd: root });
    registrySet(mainCtx, 'spoke-test', { path: worktreePath(mainCtx, 'spoke-test'), branch: 'agent/spoke-test', base: 'master' });

    const linkedCtx = makeCtx({ root: worktreePath(mainCtx, 'spoke-test') });

    assert.equal(nodePath.resolve(checkpointsDir(linkedCtx)), nodePath.resolve(checkpointsDir(mainCtx)));

    // Checkpoint escrito "de dentro" da worktree vinculada deve aparecer no
    // arquivo lido a partir da principal (e vice-versa).
    writeCheckpoint(linkedCtx, 'implementor', 175, { decisions: 'ancorado' });
    const cp = readCheckpoint(mainCtx, 'implementor', 175);
    assert.ok(cp);
    assert.equal(cp.sections.decisions, 'ancorado');
  } finally {
    fsSync.rmSync(root, { recursive: true, force: true });
  }
});
