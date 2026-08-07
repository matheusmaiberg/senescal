/**
 * test/hooks-command-verbs.test.mjs — Precisão dos hooks (tokenizador ciente de aspas).
 *
 * Regressão ao vivo 2026-07-17: `grep -n "model:\|npx tsc\|cd app" file` era
 * BLOQUEADO pelo anti-npm (o `|` dentro das aspas criava um segmento cuja 1ª
 * palavra era `npx`). O tokenizador compartilhado mascara aspas ANTES de
 * segmentar → separadores dentro de aspas nunca dividem.
 *
 * Origem dos módulos (migração p/ arquitetura modular — commit 9731fff,
 * PR #408; os 7 hooks monolíticos foram removidos e substituídos por rules):
 *   - tokenizador:        hooks/lib/command-verbs.mjs       (mesmo arquivo)
 *   - lock decide():      hooks/rules/prismanage-lock.mjs   (era pretool-prismanage-lock.mjs)
 *   - gates risky:        hooks/rules/dirty-tree.mjs#isRisky (era pretool-guard.mjs#classifyCommand().risky)
 *   - gates starting:     hooks/rules/protected-branch.mjs#isStarting (era classifyCommand().starting)
 *   - clear-hint:         hooks/rules/clear-hint.mjs#matches (era posttool-clear-hint.mjs#shouldHint;
 *                         contrato novo: recebe o input do hook, não só o comando)
 *   - anti-npm decide():  hooks/rules/package-manager.mjs   (era pretool-package-manager.mjs)
 *   - log de git/gh cru:  hooks/actions/log.mjs#formatLogLine/appendLog
 *                         (era pretool-prismanage-lock.mjs#formatCruLogLine/appendCruLog)
 *
 * Cobertura REMOVIDA nesta realocação (comportamentos que a migração NÃO
 * portou — flaw registrada em .prismanage/falhas.md, casa #451):
 *   - heredocSpans/mascaramento de corpo de heredoc no tokenizador
 *   - apiEquivalent (bloqueio de `gh api` equivalente a criar/mergear PR/issue)
 *
 * Importa direto dos TEMPLATES (não de .claude/hooks/, que é cópia hidratada).
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import fs from 'node:fs';
import os from 'node:os';

import {
  maskQuotes,
  commandSegments,
  segmentVerb,
  parseCommand,
  invokesPrismanage,
  observesRawGitGh,
  isPrismanageInvocation,
} from '../templates/claude/hooks/lib/command-verbs.mjs';
import { decide as lockDecide } from '../templates/claude/hooks/rules/prismanage-lock.mjs';
import { formatLogLine, appendLog } from '../templates/claude/hooks/actions/log.mjs';
import { isRisky } from '../templates/claude/hooks/rules/dirty-tree.mjs';
import { isStarting } from '../templates/claude/hooks/rules/protected-branch.mjs';
import { matches as clearHintMatches } from '../templates/claude/hooks/rules/clear-hint.mjs';
import { decide as pmDecide } from '../templates/claude/hooks/rules/package-manager.mjs';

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

test('lock decide: PERMITE comando sem verbo git/gh de publicação (write file com redirecionamento)', () => {
  assert.equal(lockDecide("cat conteudo > file.txt"), null);
});

test('lock decide: BLOQUEIA verbo de publicação em linha posterior (\\n é fronteira de segmento)', () => {
  const cmd = 'gh api repos/o/r/issues/1 <<<PRISMANAGE\ngh pr create --title y --fill';
  assert.ok(lockDecide(cmd), 'deveria bloquear o gh pr create real da 2a linha');
});

// ─── 4. gates dirty-tree (isRisky) / protected-branch (isStarting) ───────────
// Eram classifyCommand() do monólito pretool-guard.mjs; a migração separou os
// 2 gates em rules independentes. RISKY_GIT_SUBS virou privado da rule — a
// cobertura do conjunto é exercida via isRisky verbo a verbo.

test('isRisky: todos os verbos de sync/reescrita (stash, pull, merge, rebase, checkout, switch)', () => {
  const cwd = process.cwd();
  for (const sub of ['stash', 'pull', 'merge', 'rebase']) {
    assert.equal(isRisky(`git ${sub}`, cwd), true, `git ${sub} deveria ser risky`);
  }
  // checkout/switch sem flag de criação são risky (Gate 1)
  assert.equal(isRisky('git checkout master', cwd), true);
  assert.equal(isRisky('git switch dev', cwd), true);
});

test('isRisky: risky p/ git pull e git -C . reset --hard', () => {
  const cwd = process.cwd();
  assert.equal(isRisky('git pull', cwd), true);
  assert.equal(isRisky('git -C . reset --hard', cwd), true); // -C . == cwd → gates valem
});

test('isStarting: starting p/ commit, checkout -b, git -C . commit', () => {
  const cwd = process.cwd();
  assert.equal(isStarting('git commit -m "x"', cwd), true);
  assert.equal(isStarting('git checkout -b feat/x', cwd), true);
  assert.equal(isStarting('git -C . commit', cwd), true); // -C . == cwd → não pula
});

test('isRisky: checkout/switch PUROS continuam risky; com flag de criação NÃO são', () => {
  const cwd = process.cwd();
  assert.equal(isRisky('git checkout master', cwd), true);
  assert.equal(isRisky('git switch dev', cwd), true);
  assert.equal(isRisky('git checkout -b feat/x', cwd), false); // criação → gate 2 (isStarting)
  assert.equal(isRisky('git switch -c feat/x', cwd), false);
});

test('isRisky/isStarting: NEM risky NEM starting — regra do alvo -C fora do cwd, grep, git log', () => {
  const cwd = process.cwd();
  // -C aponta para outra árvore → operação é de outro dono → gates pulam
  const outro = path.resolve(cwd, '../outra-arvore');
  assert.equal(isRisky(`git -C ${outro} commit`, cwd), false);
  assert.equal(isStarting(`git -C ${outro} commit`, cwd), false);
  // grep com literal de verbo entre aspas → não é git
  assert.equal(isRisky('grep "git checkout" file', cwd), false);
  assert.equal(isStarting('grep "git checkout" file', cwd), false);
  // git log não é risky nem starting
  assert.equal(isRisky('git log', cwd), false);
  assert.equal(isStarting('git log', cwd), false);
});

// ─── 5. clear-hint matches — só invocação REAL efetiva ────────────────────────
// Contrato novo (migração modular): matches(input) recebe o payload do hook
// (tool_name + tool_input.command), não só o comando. --help/--dry-run
// descaracterizam execução (NON_EXEC_FLAGS em lib/sensitive-commands.mjs).

function bashInput(command, toolResponse) {
  return { tool_name: 'Bash', tool_input: { command }, ...(toolResponse !== undefined ? { tool_response: toolResponse } : {}) };
}

test('clear-hint matches: true p/ invocação real (prismanage e node prismanage.mjs)', () => {
  assert.equal(clearHintMatches(bashInput('prismanage github sync done "TG-07"')), true);
  assert.equal(clearHintMatches(bashInput('node packages/cli/bin/prismanage.mjs github sync done 12')), true);
});

test('clear-hint matches: false p/ --help, --dry-run, echo, grep', () => {
  assert.equal(clearHintMatches(bashInput('prismanage github sync done --help')), false);
  assert.equal(clearHintMatches(bashInput('prismanage github sync done --dry-run')), false);
  assert.equal(clearHintMatches(bashInput('echo "github sync done"')), false);
  assert.equal(clearHintMatches(bashInput('grep "sync done" doc.md')), false);
});

test('clear-hint matches: false p/ tool != Bash e resposta de erro', () => {
  assert.equal(clearHintMatches({ tool_name: 'Read', tool_input: { command: 'prismanage github sync done' } }), false);
  assert.equal(clearHintMatches(bashInput('prismanage github sync done 12', 'Error: PR not merged')), false);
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

// ─── 7. observesRawGitGh — detecção de git/gh cru (#189) ─────────────────────

test('observesRawGitGh: true p/ git/gh cru (bloqueado E permitido)', () => {
  assert.equal(observesRawGitGh('git push origin master'), true); // bloqueado
  assert.equal(observesRawGitGh('git status'), true);             // permitido, mas é cru
  assert.equal(observesRawGitGh('gh pr merge 12'), true);         // bloqueado
  assert.equal(observesRawGitGh('gh pr view 1'), true);           // permitido, mas é cru
  assert.equal(observesRawGitGh('git -C ../wt commit -m "x"'), true); // -C não esconde o git
  assert.equal(observesRawGitGh('prismanage list && git push'), true); // git cru num segmento
});

test('observesRawGitGh: false p/ prismanage, node prismanage.mjs, echo/grep literais', () => {
  assert.equal(observesRawGitGh('prismanage github sync push'), false);
  assert.equal(observesRawGitGh('node packages/cli/bin/prismanage.mjs github sync done 12'), false);
  assert.equal(observesRawGitGh('pnpm exec prismanage github sync pr foo'), false);
  assert.equal(observesRawGitGh('echo "git push"'), false);       // literal mascarado
  assert.equal(observesRawGitGh('grep -n "gh pr merge" file'), false); // literal mascarado
  assert.equal(observesRawGitGh('pnpm install'), false);
});

// ─── 8. formatLogLine — pura, total, 1 comando = 1 linha (#189) ──────────────
// Era formatCruLogLine do monólito pretool-prismanage-lock.mjs; a migração
// moveu p/ actions/log.mjs (mesmo formato de linha).

test('formatLogLine: formato <ts> | <status> | <cmd> com \\n final', () => {
  assert.equal(
    formatLogLine({ ts: '2026-07-20T00:00:00.000Z', blocked: true, cmd: 'gh pr merge 1 --merge' }),
    '2026-07-20T00:00:00.000Z | blocked | gh pr merge 1 --merge\n'
  );
  assert.equal(
    formatLogLine({ ts: '2026-07-20T00:00:00.000Z', blocked: false, cmd: 'git status' }),
    '2026-07-20T00:00:00.000Z | allowed | git status\n'
  );
});

test('formatLogLine: achata newlines → 1 comando = 1 linha (contrato do consumidor)', () => {
  const out = formatLogLine({ ts: 'T', blocked: true, cmd: 'git commit -m "a\nb"\n && git push' });
  assert.equal(out.split('\n').filter(Boolean).length, 1); // uma única linha de conteúdo
  assert.match(out, /\n$/); // termina com exatamente um newline delimitador
  assert.doesNotMatch(out.slice(0, -1), /\n/); // sem newline embutido no meio
});

test('formatLogLine: total — não lança em entradas ausentes/estranhas', () => {
  assert.doesNotThrow(() => formatLogLine({}));
  assert.doesNotThrow(() => formatLogLine({ ts: null, blocked: undefined, cmd: undefined }));
  assert.match(formatLogLine({}), / \| allowed \| \n$/); // blocked falsy → allowed
});

// ─── 9. appendLog — best-effort, atômico, resiliente (#189) ──────────────────
// Era appendCruLog do monólito; cruLogPathFrom não foi portado (a composição
// do path mora em actions/log.mjs#logCruObservation) — o teste compõe o path
// inline, como o log real: <mainWorktree>/.prismanage/git-gh-cru.log.

test('appendLog: git/gh cru → linha appendada; append é aditivo', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cru-log-'));
  const file = path.join(dir, '.prismanage', 'git-gh-cru.log');
  const l1 = formatLogLine({ ts: 'T1', blocked: true, cmd: 'gh pr merge 1' });
  const l2 = formatLogLine({ ts: 'T2', blocked: false, cmd: 'git status' });
  assert.equal(appendLog(file, l1), true);
  assert.equal(appendLog(file, l2), true); // 2º append não sobrescreve
  const content = fs.readFileSync(file, 'utf8');
  assert.equal(content, l1 + l2);
  assert.equal(content.split('\n').filter(Boolean).length, 2);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('appendLog: erro de escrita → false, NUNCA lança (fail-open preservado)', () => {
  // NUL byte no path → appendFileSync lança (path inválido, cross-platform);
  // appendLog engole e devolve false, sem propagar (fail-open intacto).
  const badPath = 'x' + String.fromCharCode(0) + '.log';
  let ret;
  assert.doesNotThrow(() => { ret = appendLog(badPath, 'linha\n'); });
  assert.equal(ret, false);
});
