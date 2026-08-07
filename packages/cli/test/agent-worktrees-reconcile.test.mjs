/**
 * Testes da reconciliação PURA de worktrees (GC) — src/agent/lib/worktrees.mjs
 *
 * Cobre o bug diagnosticado: `worktrees/.registry.json` pode zerar
 * (`{"agents":{}}`) enquanto worktrees git e diretórios órfãos continuam no
 * disco, e `agent check list` (antes desta função) só enxergava o que casava
 * SIMULTANEAMENTE com o filtro de branch `agent/*` E o registro.
 *
 * 100% hermético: nenhum repo git real, nenhum fs real — só objetos literais.
 * `reconcileWorktrees` não faz I/O (a coleta impura mora em worktree.mjs).
 *
 * Rodar: `node --test`
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { reconcileWorktrees, isPrunable, KIND, PRUNABLE_KINDS } from '../src/agent/lib/worktrees.mjs';

// ─── fixtures ───────────────────────────────────────────────────────────────

const ROOT = '/repo';
const WT_ROOT = '/repo/worktrees';
const CLAUDE_ROOT = '/repo/.claude/worktrees';

function baseInput(overrides = {}) {
  return {
    registry: { agents: {} },
    worktrees: [{ path: ROOT, branch: 'master' }], // worktree principal
    mainPath: ROOT,
    worktreesRoot: WT_ROOT,
    claudeWorktreesRoot: CLAUDE_ROOT,
    worktreeDirs: [],
    claudeDirs: [],
    branchPrefix: 'agent/',
    integrationBranch: 'master',
    mergedBranches: [],
    ...overrides,
  };
}

function findItem(items, name) {
  return items.find((i) => i.name === name);
}

// ─── cenário base ───────────────────────────────────────────────────────────

test('reconcileWorktrees: sem worktrees nem registro -> lista vazia', () => {
  const { items, summary } = reconcileWorktrees(baseInput());
  assert.deepEqual(items, []);
  assert.deepEqual(summary, {});
});

test('reconcileWorktrees: input totalmente omitido (defaults) -> não lança', () => {
  const { items, summary } = reconcileWorktrees();
  assert.deepEqual(items, []);
  assert.deepEqual(summary, {});
});

test('reconcileWorktrees: worktree principal nunca aparece nos itens', () => {
  const { items } = reconcileWorktrees(baseInput());
  assert.equal(items.some((i) => i.path === ROOT), false);
});

// ─── cenário nomeado: "registro vazio + worktree órfã" ──────────────────────

test('reconcileWorktrees: registro vazio + worktree git real (agent/*) -> orphan-untracked-worktree (não fica cego)', () => {
  const input = baseInput({
    registry: { agents: {} }, // zerado — o bug diagnosticado
    worktrees: [
      { path: ROOT, branch: 'master' },
      { path: `${WT_ROOT}/foo`, branch: 'agent/foo' },
    ],
    // A worktree TAMBÉM aparece na varredura de diretórios (é um dir real em
    // worktrees/) — a reconciliação não pode reportar "foo" duas vezes.
    worktreeDirs: [{ name: 'foo', path: `${WT_ROOT}/foo`, isEmpty: false, hasGitLink: true }],
  });

  const { items, summary } = reconcileWorktrees(input);
  const foo = findItem(items, 'foo');

  assert.ok(foo, 'a worktree "foo" deve aparecer (não pode ficar invisível)');
  assert.equal(foo.kind, KIND.ORPHAN_UNTRACKED_WORKTREE);
  assert.equal(foo.registered, false);
  assert.equal(foo.branch, 'agent/foo');
  assert.match(foo.reason, /registro/i);
  assert.equal(items.length, 1, 'não deve duplicar (worktree real vs. entrada da varredura de diretório)');
  assert.equal(summary[KIND.ORPHAN_UNTRACKED_WORKTREE], 1);
});

test('reconcileWorktrees: mesma worktree, mas COM entrada no registro -> active (não orphan)', () => {
  const input = baseInput({
    registry: { agents: { foo: { path: `${WT_ROOT}/foo`, branch: 'agent/foo', base: 'master' } } },
    worktrees: [
      { path: ROOT, branch: 'master' },
      { path: `${WT_ROOT}/foo`, branch: 'agent/foo' },
    ],
    worktreeDirs: [{ name: 'foo', path: `${WT_ROOT}/foo`, isEmpty: false, hasGitLink: true }],
  });

  const { items } = reconcileWorktrees(input);
  const foo = findItem(items, 'foo');
  assert.equal(foo.kind, KIND.ACTIVE);
  assert.equal(foo.registered, true);
  assert.equal(items.length, 1);
});

// ─── dir vazio ───────────────────────────────────────────────────────────────

test('reconcileWorktrees: diretório vazio em worktrees/ -> orphan-empty', () => {
  const input = baseInput({
    worktreeDirs: [{ name: 'bar', path: `${WT_ROOT}/bar`, isEmpty: true, hasGitLink: false }],
  });

  const { items, summary } = reconcileWorktrees(input);
  assert.equal(items.length, 1);
  assert.equal(items[0].kind, KIND.ORPHAN_EMPTY);
  assert.equal(items[0].path, `${WT_ROOT}/bar`);
  assert.equal(summary[KIND.ORPHAN_EMPTY], 1);
  assert.equal(isPrunable(items[0]), true);
});

test('reconcileWorktrees: diretório vazio em .claude/worktrees/ também é pego', () => {
  const input = baseInput({
    claudeDirs: [{ name: 'review-pr-9', path: `${CLAUDE_ROOT}/review-pr-9`, isEmpty: true, hasGitLink: false }],
  });

  const { items } = reconcileWorktrees(input);
  assert.equal(items.length, 1);
  assert.equal(items[0].kind, KIND.ORPHAN_EMPTY);
  assert.equal(items[0].root, 'claude');
});

// ─── dangling ────────────────────────────────────────────────────────────────

test('reconcileWorktrees: diretório com arquivos mas sem .git -> orphan-dangling', () => {
  const input = baseInput({
    worktreeDirs: [{ name: 'baz', path: `${WT_ROOT}/baz`, isEmpty: false, hasGitLink: false }],
  });

  const { items, summary } = reconcileWorktrees(input);
  assert.equal(items.length, 1);
  assert.equal(items[0].kind, KIND.ORPHAN_DANGLING);
  assert.match(items[0].reason, /sem ".git"/i);
  assert.equal(summary[KIND.ORPHAN_DANGLING], 1);
  assert.equal(isPrunable(items[0]), true);
});

test('reconcileWorktrees: diretório com .git mas fora do "git worktree list" -> orphan-dangling-gitlink (NUNCA prunável, evita perda de dados)', () => {
  const input = baseInput({
    worktreeDirs: [{ name: 'weird', path: `${WT_ROOT}/weird`, isEmpty: false, hasGitLink: true }],
  });

  const { items } = reconcileWorktrees(input);
  assert.equal(items.length, 1);
  assert.equal(items[0].kind, KIND.ORPHAN_DANGLING_GITLINK);
  assert.match(items[0].reason, /NÃO removido automaticamente/);
  // Crítico: um dir com ".git" pode ser uma worktree deslistada com trabalho
  // não-commitado OU um repo git aninhado — apagar = perda de dados. Ele NUNCA
  // pode entrar na lista de auto-prune (regressão do bug pego no review Opus).
  assert.equal(isPrunable(items[0]), false);
});

// ─── branch mergeada (stale) ─────────────────────────────────────────────────

test('reconcileWorktrees: branch de agente já mergeada -> stale (mesmo registrada)', () => {
  const input = baseInput({
    registry: { agents: { done: { path: `${WT_ROOT}/done`, branch: 'agent/done' } } },
    worktrees: [
      { path: ROOT, branch: 'master' },
      { path: `${WT_ROOT}/done`, branch: 'agent/done' },
    ],
    mergedBranches: ['agent/done'],
  });

  const { items, summary } = reconcileWorktrees(input);
  const done = findItem(items, 'done');
  assert.equal(done.kind, KIND.STALE);
  assert.equal(done.registered, true);
  assert.match(done.reason, /já mergeada/);
  assert.match(done.reason, /sync finish done/);
  assert.equal(summary[KIND.STALE], 1);
  assert.equal(isPrunable(done), false, 'stale NUNCA é auto-removível — precisa passar por finish/remove');
});

test('reconcileWorktrees: aceita mergedBranches como array OU Set', () => {
  const asArray = reconcileWorktrees(baseInput({
    registry: { agents: { done: {} } },
    worktrees: [{ path: ROOT, branch: 'master' }, { path: `${WT_ROOT}/done`, branch: 'agent/done' }],
    mergedBranches: ['agent/done'],
  }));
  const asSet = reconcileWorktrees(baseInput({
    registry: { agents: { done: {} } },
    worktrees: [{ path: ROOT, branch: 'master' }, { path: `${WT_ROOT}/done`, branch: 'agent/done' }],
    mergedBranches: new Set(['agent/done']),
  }));
  assert.equal(findItem(asArray.items, 'done').kind, KIND.STALE);
  assert.equal(findItem(asSet.items, 'done').kind, KIND.STALE);
});

// ─── worktree ad hoc fora da convenção (ex.: agente de review) ──────────────

// ─── sessões do Claude Code (TG-02, RAD-007/008) ─────────────────────────────

test('reconcileWorktrees: worktree em .claude/worktrees/ com branch fora de agent/* -> claude-session (RAD-007)', () => {
  const input = baseInput({
    worktrees: [
      { path: ROOT, branch: 'master' },
      { path: `${CLAUDE_ROOT}/review-pr-9`, branch: 'worktree-review-pr-9' },
    ],
  });

  const { items } = reconcileWorktrees(input);
  assert.equal(items.length, 1);
  assert.equal(items[0].kind, KIND.CLAUDE_SESSION);
  assert.equal(items[0].root, 'claude');
  assert.equal(items[0].branch, 'worktree-review-pr-9');
  assert.match(items[0].reason, /sessão do Claude Code/);
});

test('reconcileWorktrees: claude-session NUNCA é prunável (RAD-007)', () => {
  const input = baseInput({
    worktrees: [
      { path: ROOT, branch: 'master' },
      { path: `${CLAUDE_ROOT}/sess`, branch: 'worktree-sess' },
    ],
  });
  const { items } = reconcileWorktrees(input);
  assert.equal(isPrunable(items[0]), false);
});

test('reconcileWorktrees: claude-session com branch já mergeada -> reason anota encerramento manual (RAD-008)', () => {
  const input = baseInput({
    worktrees: [
      { path: ROOT, branch: 'master' },
      { path: `${CLAUDE_ROOT}/sess`, branch: 'worktree-sess' },
    ],
    mergedBranches: ['worktree-sess'],
  });
  const { items } = reconcileWorktrees(input);
  // Sem isSessionAliveFn → assume viva (fail-safe) → continua CLAUDE_SESSION.
  assert.equal(items[0].kind, KIND.CLAUDE_SESSION);
  assert.match(items[0].reason, /absorvida/);
});

// ─── #398: detecção de sessão SDK viva vs morta ─────────────────────────────

test('reconcileWorktrees: claude-session mergeada + SEM processo -> CLAUDE_SESSION_STALE', () => {
  const input = baseInput({
    worktrees: [
      { path: ROOT, branch: 'master' },
      { path: `${CLAUDE_ROOT}/agent-a3d5`, branch: 'feat/issue-375' },
    ],
    mergedBranches: ['feat/issue-375'],
    isSessionAliveFn: () => false, // detector injetado: nenhuma sessão viva
  });
  const { items } = reconcileWorktrees(input);
  assert.equal(items.length, 1);
  assert.equal(items[0].kind, KIND.CLAUDE_SESSION_STALE);
  assert.match(items[0].reason, /sessão SDK morta/);
  assert.match(items[0].reason, /feat\/issue-375/);
  assert.match(items[0].reason, /git worktree remove/);
  // Review c1 F3: wording honesto — detecção ≠ fato ontológico.
  assert.match(items[0].reason, /nenhum processo Claude detectado/);
  assert.doesNotMatch(items[0].reason, /sem processo Claude/);
  // Review c1 F6: stale é warn-only — NUNCA prunável automaticamente.
  assert.equal(isPrunable(items[0]), false, 'CLAUDE_SESSION_STALE nunca é auto-removível — só avisado');
  assert.equal(PRUNABLE_KINDS.includes(KIND.CLAUDE_SESSION_STALE), false);
});

test('reconcileWorktrees: claude-session mergeada + COM processo -> CLAUDE_SESSION (viva)', () => {
  const input = baseInput({
    worktrees: [
      { path: ROOT, branch: 'master' },
      { path: `${CLAUDE_ROOT}/agent-live`, branch: 'feat/issue-999' },
    ],
    mergedBranches: ['feat/issue-999'],
    isSessionAliveFn: () => true, // detector injetado: sessão viva
  });
  const { items } = reconcileWorktrees(input);
  assert.equal(items.length, 1);
  assert.equal(items[0].kind, KIND.CLAUDE_SESSION);
  assert.match(items[0].reason, /processo ativo detectado/);
});

test('reconcileWorktrees: claude-session NÃO mergeada + SEM processo -> CLAUDE_SESSION (intocável)', () => {
  // Branch ainda não mergeada: mesmo sem processo, NÃO é stale (pode ter
  // trabalho não-commitado).
  const input = baseInput({
    worktrees: [
      { path: ROOT, branch: 'master' },
      { path: `${CLAUDE_ROOT}/agent-wip`, branch: 'feat/issue-wip' },
    ],
    mergedBranches: [], // NÃO mergeada
    isSessionAliveFn: () => false,
  });
  const { items } = reconcileWorktrees(input);
  assert.equal(items.length, 1);
  assert.equal(items[0].kind, KIND.CLAUDE_SESSION); // não é stale!
  // Review c1 F1: o reason reflete o estado REAL — com detector presente e
  // sessão morta, o motivo de intocável é a branch NÃO mergeada (pode ter
  // trabalho não-commitado), nunca "processo ativo detectado".
  assert.doesNotMatch(items[0].reason, /processo ativo detectado/);
  assert.match(items[0].reason, /branch não mergeada/);
  assert.match(items[0].reason, /trabalho não commitado/);
});

test('reconcileWorktrees: F2 — detector só é consultado quando a branch está mergeada (lazy)', () => {
  // O scan de processos (wmic/ps, até 3s cada) só muda a classificação quando
  // a branch está mergeada (stale = mergeada + morta). Com branch aberta o
  // item é CLAUDE_SESSION de qualquer jeito — pagar o scan é latência inútil.
  const calls = [];
  const input = baseInput({
    worktrees: [
      { path: ROOT, branch: 'master' },
      { path: `${CLAUDE_ROOT}/agent-merged`, branch: 'feat/issue-merged' },
      { path: `${CLAUDE_ROOT}/agent-open`, branch: 'feat/issue-open' },
    ],
    mergedBranches: ['feat/issue-merged'],
    isSessionAliveFn: (p) => { calls.push(p); return true; },
  });
  const { items } = reconcileWorktrees(input);
  assert.equal(calls.length, 1, 'detector deve rodar apenas para a worktree com branch mergeada');
  assert.equal(calls[0], `${CLAUDE_ROOT}/agent-merged`);
  const open = items.find((i) => i.name === 'agent-open');
  assert.equal(open.kind, KIND.CLAUDE_SESSION);
});

test('reconcileWorktrees: sem isSessionAliveFn -> assume viva (compatibilidade retroativa)', () => {
  // Sem o detector (ex.: chamadas antigas, testes legados), o comportamento
  // é o mesmo de antes: mergeada → claude-session com nota de "absorvida".
  const input = baseInput({
    worktrees: [
      { path: ROOT, branch: 'master' },
      { path: `${CLAUDE_ROOT}/agent-old`, branch: 'feat/issue-old' },
    ],
    mergedBranches: ['feat/issue-old'],
  });
  const { items } = reconcileWorktrees(input);
  assert.equal(items[0].kind, KIND.CLAUDE_SESSION);
  assert.match(items[0].reason, /detector de processo não fornecido/);
});

test('reconcileWorktrees: detector por-path específico — stale só quando o path bate', () => {
  // Detector realista: retorna true só pro path da sessão viva.
  const alivePath = `${CLAUDE_ROOT}/agent-alive`;
  const input = baseInput({
    worktrees: [
      { path: ROOT, branch: 'master' },
      { path: alivePath, branch: 'feat/issue-alive' },
      { path: `${CLAUDE_ROOT}/agent-dead`, branch: 'feat/issue-dead' },
    ],
    mergedBranches: ['feat/issue-alive', 'feat/issue-dead'],
    isSessionAliveFn: (p) => p === alivePath,
  });
  const { items } = reconcileWorktrees(input);
  const alive = items.find((i) => i.name === 'agent-alive');
  const dead = items.find((i) => i.name === 'agent-dead');
  assert.equal(alive.kind, KIND.CLAUDE_SESSION);
  assert.equal(dead.kind, KIND.CLAUDE_SESSION_STALE);
});

test('reconcileWorktrees: claude session com HEAD destacado -> claude-session (não lança)', () => {
  const input = baseInput({
    worktrees: [
      { path: ROOT, branch: 'master' },
      { path: `${CLAUDE_ROOT}/review-pr-9`, detached: true }, // sem `branch`
    ],
  });

  const { items } = reconcileWorktrees(input);
  assert.equal(items.length, 1);
  assert.equal(items[0].kind, KIND.CLAUDE_SESSION);
  assert.equal(items[0].branch, null);
  assert.match(items[0].reason, /HEAD destacado/);
});

test('reconcileWorktrees: worktree em worktrees/ (não .claude) com branch fora de agent/* PERMANECE orphan-untracked-worktree', () => {
  const input = baseInput({
    worktrees: [
      { path: ROOT, branch: 'master' },
      { path: `${WT_ROOT}/adhoc`, branch: 'fix/issue-9' },
    ],
  });

  const { items } = reconcileWorktrees(input);
  assert.equal(items.length, 1);
  assert.equal(items[0].kind, KIND.ORPHAN_UNTRACKED_WORKTREE);
  assert.equal(items[0].root, 'worktrees');
  assert.match(items[0].reason, /fora da convenção/);
});

// ─── worktree efêmera de integração ──────────────────────────────────────────

test('reconcileWorktrees: worktree efêmera "_integration" em andamento -> active, nunca remover', () => {
  const input = baseInput({
    worktrees: [
      { path: ROOT, branch: 'master' },
      { path: `${WT_ROOT}/_integration`, detached: true },
    ],
  });

  const { items } = reconcileWorktrees(input);
  assert.equal(items.length, 1);
  assert.equal(items[0].kind, KIND.ACTIVE);
  assert.equal(items[0].name, '_integration');
  assert.match(items[0].reason, /NUNCA remover/);
});

test('reconcileWorktrees: nome customizado de worktree de integração via integrationWorktreeName', () => {
  const input = baseInput({
    integrationWorktreeName: '_merge-tmp',
    worktrees: [
      { path: ROOT, branch: 'master' },
      { path: `${WT_ROOT}/_merge-tmp`, detached: true },
    ],
  });

  const { items } = reconcileWorktrees(input);
  assert.equal(items[0].kind, KIND.ACTIVE);
  assert.equal(items[0].name, '_merge-tmp');
});

test('reconcileWorktrees: resíduo (dir vazio) chamado "_integration" — SEM worktree git real -> prunável', () => {
  // Merge anterior morreu no meio: `git worktree add --detach` nunca rodou (ou
  // já foi removida do lado do git), mas sobrou o diretório vazio no disco.
  const input = baseInput({
    worktreeDirs: [{ name: '_integration', path: `${WT_ROOT}/_integration`, isEmpty: true, hasGitLink: false }],
  });

  const { items } = reconcileWorktrees(input);
  assert.equal(items.length, 1);
  assert.equal(items[0].kind, KIND.ORPHAN_EMPTY);
  assert.equal(isPrunable(items[0]), true);
});

// ─── worktree fora das raízes gerenciadas ───────────────────────────────────

test('reconcileWorktrees: worktree git fora de worktrees/ e .claude/worktrees/ -> ignorada (fora do escopo do GC)', () => {
  const input = baseInput({
    worktrees: [
      { path: ROOT, branch: 'master' },
      { path: '/outro/lugar/qualquer', branch: 'algum/branch' },
    ],
  });

  const { items } = reconcileWorktrees(input);
  assert.deepEqual(items, []);
});

// ─── registro fantasma ───────────────────────────────────────────────────────

test('reconcileWorktrees: entrada de registro sem worktree git nem dir correspondente -> orphan-registry', () => {
  const input = baseInput({
    registry: { agents: { ghost: { path: `${WT_ROOT}/ghost`, branch: 'agent/ghost', task: 'algo antigo' } } },
    // Sem worktree git, sem entrada em worktreeDirs — o diretório sumiu de vez.
  });

  const { items, summary } = reconcileWorktrees(input);
  assert.equal(items.length, 1);
  assert.equal(items[0].kind, KIND.ORPHAN_REGISTRY);
  assert.equal(items[0].name, 'ghost');
  assert.match(items[0].reason, /entrada fantasma/);
  assert.equal(summary[KIND.ORPHAN_REGISTRY], 1);
  assert.equal(isPrunable(items[0]), false, 'orphan-registry é limpeza de registro, não de arquivo — não é "prunable" por rm');
});

test('reconcileWorktrees: registro fantasma cujo path AINDA existe como dir dangling -> mescla num único item', () => {
  const input = baseInput({
    registry: { agents: { ghost: { path: `${WT_ROOT}/ghost`, branch: 'agent/ghost' } } },
    worktreeDirs: [{ name: 'ghost', path: `${WT_ROOT}/ghost`, isEmpty: false, hasGitLink: false }],
  });

  const { items } = reconcileWorktrees(input);
  assert.equal(items.length, 1, 'não deve criar 2 itens (um do dir-scan, outro do registro) pro mesmo "ghost"');
  assert.equal(items[0].kind, KIND.ORPHAN_DANGLING);
  assert.equal(items[0].registered, true);
  assert.match(items[0].reason, /registro ainda referencia/);
});

// ─── summary agregado ────────────────────────────────────────────────────────

test('reconcileWorktrees: summary agrega corretamente um cenário misto', () => {
  const input = baseInput({
    registry: {
      agents: {
        alive: { path: `${WT_ROOT}/alive`, branch: 'agent/alive' },
        ghost: { path: `${WT_ROOT}/ghost`, branch: 'agent/ghost' },
      },
    },
    worktrees: [
      { path: ROOT, branch: 'master' },
      { path: `${WT_ROOT}/alive`, branch: 'agent/alive' },
      { path: `${WT_ROOT}/done`, branch: 'agent/done' },
      { path: `${CLAUDE_ROOT}/review-pr-1`, branch: 'fix/issue-1' },
    ],
    worktreeDirs: [
      { name: 'alive', path: `${WT_ROOT}/alive`, isEmpty: false, hasGitLink: true },
      { name: 'done', path: `${WT_ROOT}/done`, isEmpty: false, hasGitLink: true },
      { name: 'empty-one', path: `${WT_ROOT}/empty-one`, isEmpty: true, hasGitLink: false },
      { name: 'dangling-one', path: `${WT_ROOT}/dangling-one`, isEmpty: false, hasGitLink: false },
    ],
    claudeDirs: [
      { name: 'review-pr-1', path: `${CLAUDE_ROOT}/review-pr-1`, isEmpty: false, hasGitLink: true },
    ],
    mergedBranches: ['agent/done'],
  });

  const { items, summary } = reconcileWorktrees(input);

  assert.equal(summary[KIND.ACTIVE], 1); // alive
  assert.equal(summary[KIND.STALE], 1); // done
  assert.equal(summary[KIND.CLAUDE_SESSION], 1); // review-pr-1 (sessão claude, branch fora de agent/*)
  assert.equal(summary[KIND.ORPHAN_EMPTY], 1); // empty-one
  assert.equal(summary[KIND.ORPHAN_DANGLING], 1); // dangling-one
  assert.equal(summary[KIND.ORPHAN_REGISTRY], 1); // ghost
  assert.equal(items.length, 6);
  assert.equal(items.filter(isPrunable).length, 2); // só empty-one e dangling-one
});

// ─── case-insensitividade de path (Windows) ─────────────────────────────────

test('reconcileWorktrees: caseInsensitivePaths:true casa paths com capitalização diferente (Windows)', () => {
  const input = baseInput({
    caseInsensitivePaths: true,
    worktrees: [
      { path: ROOT, branch: 'master' },
      { path: `${WT_ROOT}/Foo`.toUpperCase(), branch: 'agent/foo' }, // "/REPO/WORKTREES/FOO"
    ],
    worktreeDirs: [{ name: 'Foo', path: `${WT_ROOT}/Foo`, isEmpty: false, hasGitLink: true }], // capitalização diferente
  });

  const { items } = reconcileWorktrees(input);
  assert.equal(items.length, 1, 'mesmo path com capitalização diferente deve deduplicar');
});

test('reconcileWorktrees: caseInsensitivePaths:false NÃO casa capitalização diferente (documenta o comportamento)', () => {
  const input = baseInput({
    caseInsensitivePaths: false,
    worktrees: [
      { path: ROOT, branch: 'master' },
      { path: `${WT_ROOT}/Foo`, branch: 'agent/foo' },
    ],
    worktreeDirs: [{ name: 'FOO', path: `${WT_ROOT}/FOO`, isEmpty: false, hasGitLink: true }],
  });

  const { items } = reconcileWorktrees(input);
  // Sem normalização de case, os dois paths são tratados como diferentes -> 2 itens.
  assert.equal(items.length, 2);
});

// ─── múltiplos agentes ativos simultâneos (não deve haver falso positivo) ───

test('reconcileWorktrees: vários agentes ativos e registrados -> todos active, nenhum órfão', () => {
  const input = baseInput({
    registry: {
      agents: {
        a: { path: `${WT_ROOT}/a`, branch: 'agent/a' },
        b: { path: `${WT_ROOT}/b`, branch: 'agent/b' },
      },
    },
    worktrees: [
      { path: ROOT, branch: 'master' },
      { path: `${WT_ROOT}/a`, branch: 'agent/a' },
      { path: `${WT_ROOT}/b`, branch: 'agent/b' },
    ],
    worktreeDirs: [
      { name: 'a', path: `${WT_ROOT}/a`, isEmpty: false, hasGitLink: true },
      { name: 'b', path: `${WT_ROOT}/b`, isEmpty: false, hasGitLink: true },
    ],
  });

  const { items, summary } = reconcileWorktrees(input);
  assert.equal(items.length, 2);
  assert.ok(items.every((i) => i.kind === KIND.ACTIVE));
  assert.equal(summary[KIND.ACTIVE], 2);
});
