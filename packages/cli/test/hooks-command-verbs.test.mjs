/**
 * test/hooks-command-verbs.test.mjs — Precisão dos 4 hooks (tokenizador ciente de aspas).
 *
 * Regressão ao vivo 2026-07-17: `grep -n "model:\|npx tsc\|cd app" file` era
 * BLOQUEADO pelo pretool-package-manager (o `|` dentro das aspas criava um
 * segmento cuja 1ª palavra era `npx`). O tokenizador compartilhado mascara aspas
 * ANTES de segmentar → separadores dentro de aspas nunca dividem.
 *
 * Importa direto dos TEMPLATES (não de .claude/hooks/, que é cópia hidratada).
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';

import {
  maskQuotes,
  commandSegments,
  segmentVerb,
  parseCommand,
  invokesPrismanage,
  isPrismanageInvocation,
} from '../templates/claude/hooks/lib/command-verbs.mjs';
import { decide as lockDecide } from '../templates/claude/hooks/pretool-prismanage-lock.mjs';
import { classifyCommand, RISKY_GIT_SUBS } from '../templates/claude/hooks/pretool-guard.mjs';
import { shouldHint } from '../templates/claude/hooks/posttool-clear-hint.mjs';
import { decide as pmDecide } from '../templates/claude/hooks/pretool-package-manager.mjs';

// ─── 1. maskQuotes / commandSegments ─────────────────────────────────────────

test('maskQuotes: conteúdo entre aspas some, índices preservados', () => {
  assert.equal(maskQuotes("a 'b;c' d"), "a '   ' d");
  assert.equal(maskQuotes('a "b;c" d'), 'a "   " d');
  assert.equal(maskQuotes(maskQuotes("a 'b;c' d")).length, "a 'b;c' d".length);
});

test('maskQuotes: \\" não fecha aspas duplas (escape)', () => {
  const input = 'git commit -m "usa \\"gh pr merge\\""';
  const out = maskQuotes(input);
  assert.equal(out.length, input.length); // índices preservados
  assert.doesNotMatch(out, /gh pr merge/); // literal dentro das aspas foi mascarado
  assert.match(out, /^git commit -m ".*"$/); // aspas delimitadoras permanecem
});

test('commandSegments: REGRESSÃO grep com alternation entre aspas → 1 segmento', () => {
  const segs = commandSegments('grep -n "model:\\|npx tsc\\|cd app" file');
  assert.equal(segs.length, 1);
  assert.match(segs[0], /^grep -n/);
});

test('commandSegments: separador dentro de aspas NÃO divide; && divide', () => {
  assert.deepEqual(commandSegments('echo "a; b" && npm i'), ['echo "a; b"', 'npm i']);
});

test('commandSegments: subshell e pipes dividem', () => {
  assert.deepEqual(commandSegments('(npm i)'), ['npm i']);
  assert.deepEqual(commandSegments('a | b'), ['a', 'b']);
});

// ─── 2. segmentVerb ──────────────────────────────────────────────────────────

test('segmentVerb: git -C <path> resolve sub e captura gitDirTarget', () => {
  const s = segmentVerb('git -C ../wt commit -m "x"');
  assert.equal(s.cmd, 'git');
  assert.equal(s.sub, 'commit');
  assert.equal(s.gitDirTarget, '../wt');
});

test('segmentVerb: git -c <k=v> consome valor, acha sub real', () => {
  assert.equal(segmentVerb('git -c user.name=x push').sub, 'push');
});

test('segmentVerb: --git-dir=path inline captura target', () => {
  assert.equal(segmentVerb('git --git-dir=/repo/.git status').sub, 'status');
});

test('segmentVerb: não-git → sub é a 2ª palavra', () => {
  const s = segmentVerb('gh pr create --fill');
  assert.equal(s.cmd, 'gh');
  assert.equal(s.sub, 'pr');
  assert.equal(s.words[2], 'create');
});

test('segmentVerb: vazio → null', () => {
  assert.equal(segmentVerb('   '), null);
  assert.equal(segmentVerb(''), null);
});

// ─── 3. lock decide() — bloqueia verbos REAIS, permite literais ───────────────

test('lock decide: BLOQUEIA gh pr create / git push / git -C /x push', () => {
  assert.ok(lockDecide('gh pr create --fill'));
  assert.ok(lockDecide('git push origin master'));
  assert.ok(lockDecide('git -C /x push'));
  assert.ok(lockDecide('gh pr merge 12'));
  assert.ok(lockDecide('git worktree add w/x'));
});

test('lock decide: PERMITE literal em commit, echo, prismanage, node prismanage.mjs', () => {
  // regressão memória pretool-lock-commit-message: literal mascarado → não dispara
  assert.equal(lockDecide('git commit -m "usa gh pr merge para integrar"'), null);
  assert.equal(lockDecide('echo "git push"'), null);
  assert.equal(lockDecide('prismanage github sync push'), null);
  assert.equal(lockDecide('node packages/cli/bin/prismanage.mjs github sync push'), null);
});

// ─── 4. guard classifyCommand ────────────────────────────────────────────────

test('classifyCommand: RISKY_GIT_SUBS exportado e completo', () => {
  assert.ok(RISKY_GIT_SUBS.has('pull'));
  assert.ok(RISKY_GIT_SUBS.has('checkout'));
  assert.ok(RISKY_GIT_SUBS.has('switch'));
  for (const s of ['stash', 'pull', 'merge', 'rebase', 'checkout', 'switch']) assert.ok(RISKY_GIT_SUBS.has(s));
});

test('classifyCommand: risky p/ git pull e git -C . reset --hard', () => {
  assert.equal(classifyCommand('git pull').risky, true);
  assert.equal(classifyCommand('git -C . reset --hard').risky, true); // -C . == cwd → gates valem
});

test('classifyCommand: starting p/ commit, checkout -b, git -C . commit', () => {
  assert.equal(classifyCommand('git commit -m "x"').starting, true);
  assert.equal(classifyCommand('git checkout -b feat/x').starting, true);
  assert.equal(classifyCommand('git -C . commit').starting, true); // -C . == cwd → não pula
});

test('classifyCommand: checkout/switch PUROS continuam risky (Gate 1 como hoje)', () => {
  assert.equal(classifyCommand('git checkout master').risky, true);
  assert.equal(classifyCommand('git switch dev').risky, true);
});

test('classifyCommand: NEM risky NEM starting — regra do alvo -C fora do cwd, grep, git log', () => {
  const cwd = process.cwd();
  // -C aponta para outra árvore → operação é de outro dono → gates pulam
  const outro = path.resolve(cwd, '../outra-arvore');
  const r = classifyCommand(`git -C ${outro} commit`, { cwd });
  assert.equal(r.risky, false);
  assert.equal(r.starting, false);
  // grep com literal de verbo entre aspas → não é git
  assert.deepEqual(classifyCommand('grep "git checkout" file'), { risky: false, starting: false });
  // git log não é risky nem starting
  assert.deepEqual(classifyCommand('git log'), { risky: false, starting: false });
});

// ─── 5. clear-hint shouldHint — só invocação REAL efetiva ────────────────────

test('shouldHint: true p/ invocação real (prismanage e node prismanage.mjs)', () => {
  assert.equal(shouldHint('prismanage github sync done "TG-07"'), true);
  assert.equal(shouldHint('node packages/cli/bin/prismanage.mjs github sync done 12'), true);
});

test('shouldHint: false p/ --help, --dry-run, echo, grep', () => {
  assert.equal(shouldHint('prismanage github sync done --help'), false);
  assert.equal(shouldHint('prismanage github sync done --dry-run'), false);
  assert.equal(shouldHint('echo "github sync done"'), false);
  assert.equal(shouldHint('grep "sync done" doc.md'), false);
});

// ─── 6. package-manager — contrato antigo + regressão grep ───────────────────

test('package-manager decide: bloqueia npm/yarn/npx como 1º token de segmento', () => {
  assert.ok(pmDecide('npm install'));
  assert.ok(pmDecide('yarn add x'));
  assert.ok(pmDecide('npx create-react-app'));
});

test('package-manager decide: PERMITE npm como prosa/argumento', () => {
  assert.equal(pmDecide('git commit -m "migra de npm para pnpm"'), null);
});

test('package-manager decide: REGRESSÃO grep com alternation entre aspas → permite', () => {
  assert.equal(pmDecide('grep -nE "foo|npx tsc" file.mjs'), null);
  assert.equal(pmDecide('git commit -m "docs: npx no exemplo; npm tambem"'), null);
});

test('package-manager decide: exceções continuam liberadas (-g, publish, view)', () => {
  assert.equal(pmDecide('npm install -g prismanage'), null);
  assert.equal(pmDecide('npm publish'), null);
  assert.equal(pmDecide('npm view left-pad'), null);
});

// ─── helpers auxiliares do tokenizador ───────────────────────────────────────

test('invokesPrismanage: casa prismanage e node prismanage.mjs; não casa literal', () => {
  assert.equal(invokesPrismanage('prismanage github sync push'), true);
  assert.equal(invokesPrismanage('node packages/cli/bin/prismanage.mjs github sync push'), true);
  assert.equal(invokesPrismanage('git commit -m "rode prismanage"'), false); // mascarado
});

test('invokesPrismanage: wrappers pnpm exec/dlx/fallthrough contam (review c1 #174, E1)', () => {
  assert.equal(invokesPrismanage('pnpm exec prismanage github sync push'), true);
  assert.equal(invokesPrismanage('pnpm dlx prismanage github sync push'), true);
  assert.equal(invokesPrismanage('pnpm dlx prismanage@latest github sync push'), true);
  assert.equal(invokesPrismanage('pnpm prismanage github sync push'), true); // bin fallthrough
  assert.equal(invokesPrismanage('pnpm -s exec prismanage list'), true); // flags intercaladas
  // pnpm SEM prismanage não conta
  assert.equal(invokesPrismanage('pnpm install'), false);
  assert.equal(invokesPrismanage('pnpm exec eslint src/'), false);
  assert.equal(invokesPrismanage('pnpm dlx cowsay hi'), false);
  assert.equal(invokesPrismanage('echo "pnpm exec prismanage x"'), false); // mascarado
});

test('lock decide: PERMITE pnpm exec prismanage (invocação legítima, fix de graça do E1)', () => {
  assert.equal(lockDecide('pnpm exec prismanage github sync pr foo'), null);
  assert.equal(lockDecide('pnpm dlx prismanage github sync push'), null);
});

test('isPrismanageInvocation: casa requiredArgs nas formas pnpm', () => {
  assert.equal(isPrismanageInvocation('pnpm exec prismanage github sync done', ['github', 'sync', 'done']), true);
  assert.equal(isPrismanageInvocation('pnpm exec prismanage github sync done --dry-run', ['github', 'sync', 'done'], { excludeFlags: ['--dry-run'] }), false);
  assert.equal(isPrismanageInvocation('pnpm exec prismanage github sync push', ['github', 'sync', 'done']), false);
});

test('parseCommand: monta todos os segmentos', () => {
  const segs = parseCommand('git push && echo done');
  assert.equal(segs.length, 2);
  assert.equal(segs[0].sub, 'push');
  assert.equal(segs[1].cmd, 'echo');
});
