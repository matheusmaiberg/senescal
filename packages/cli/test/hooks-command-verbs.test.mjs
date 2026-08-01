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
import fs from 'node:fs';
import os from 'node:os';

import {
  maskQuotes,
  heredocSpans,
  commandSegments,
  segmentVerb,
  parseCommand,
  invokesPrismanage,
  observesRawGitGh,
  isPrismanageInvocation,
} from '../templates/claude/hooks/lib/command-verbs.mjs';
import {
  decide as lockDecide,
  formatCruLogLine,
  appendCruLog,
  cruLogPathFrom,
} from '../templates/claude/hooks/pretool-prismanage-lock.mjs';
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

// ─── 8. formatCruLogLine — pura, total, 1 comando = 1 linha (#189) ───────────

test('formatCruLogLine: formato <ts> | <status> | <cmd> com \\n final', () => {
  assert.equal(
    formatCruLogLine({ ts: '2026-07-20T00:00:00.000Z', blocked: true, cmd: 'gh pr merge 1 --merge' }),
    '2026-07-20T00:00:00.000Z | blocked | gh pr merge 1 --merge\n'
  );
  assert.equal(
    formatCruLogLine({ ts: '2026-07-20T00:00:00.000Z', blocked: false, cmd: 'git status' }),
    '2026-07-20T00:00:00.000Z | allowed | git status\n'
  );
});

test('formatCruLogLine: achata newlines → 1 comando = 1 linha (contrato do consumidor)', () => {
  const out = formatCruLogLine({ ts: 'T', blocked: true, cmd: 'git commit -m "a\nb"\n && git push' });
  assert.equal(out.split('\n').filter(Boolean).length, 1); // uma única linha de conteúdo
  assert.match(out, /\n$/); // termina com exatamente um newline delimitador
  assert.doesNotMatch(out.slice(0, -1), /\n/); // sem newline embutido no meio
});

test('formatCruLogLine: total — não lança em entradas ausentes/estranhas', () => {
  assert.doesNotThrow(() => formatCruLogLine({}));
  assert.doesNotThrow(() => formatCruLogLine({ ts: null, blocked: undefined, cmd: undefined }));
  assert.match(formatCruLogLine({}), / \| allowed \| \n$/); // blocked falsy → allowed
});

// ─── 9. appendCruLog — best-effort, atômico, resiliente (#189) ───────────────

test('appendCruLog: git/gh cru → linha appendada; append é aditivo', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cru-log-'));
  const file = cruLogPathFrom(dir); // exercita a composição do path também
  const l1 = formatCruLogLine({ ts: 'T1', blocked: true, cmd: 'gh pr merge 1' });
  const l2 = formatCruLogLine({ ts: 'T2', blocked: false, cmd: 'git status' });
  assert.equal(appendCruLog(file, l1), true);
  assert.equal(appendCruLog(file, l2), true); // 2º append não sobrescreve
  const content = fs.readFileSync(file, 'utf8');
  assert.equal(content, l1 + l2);
  assert.equal(content.split('\n').filter(Boolean).length, 2);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('appendCruLog: erro de escrita → false, NUNCA lança (fail-open preservado)', () => {
  // NUL byte no path → appendFileSync lança (path inválido, cross-platform);
  // appendCruLog engole e devolve false, sem propagar (fail-open intacto).
  const badPath = 'x' + String.fromCharCode(0) + '.log';
  let ret;
  assert.doesNotThrow(() => { ret = appendCruLog(badPath, 'linha\n'); });
  assert.equal(ret, false);
});

// ─── 10. heredoc — furo real desta sessão ────────────────────────────────────

test('heredocSpans: mascara corpo de heredoc simples ate a linha delimitadora', () => {
  const cmd = "cat <<'EOF'\nlinha 1\nlinha 2\nEOF\necho depois";
  const spans = heredocSpans(cmd);
  assert.equal(spans.length, 1);
  const [start, end] = spans[0];
  assert.equal(cmd.slice(end), '\necho depois');
  assert.ok(cmd.slice(start, end).includes('linha 1'));
});

test('heredocSpans: <<-EOF com fechamento indentado por tabs', () => {
  const cmd = "cat <<-EOF\n\tprismanage no corpo\n\tEOF\necho fim";
  assert.equal(heredocSpans(cmd).length, 1);
});

test('heredocSpans: sem fechamento -> mascara ate o fim (conservador)', () => {
  const cmd = "cat <<'EOF'\nsem fechamento nunca mais";
  const [_start, end] = heredocSpans(cmd)[0];
  assert.equal(end, cmd.length);
});

test('maskQuotes: corpo de heredoc vira espacos, indices preservados', () => {
  const cmd = "cat <<'EOF'\nprismanage no corpo\nEOF";
  const out = maskQuotes(cmd);
  assert.equal(out.length, cmd.length);
  assert.doesNotMatch(out, /prismanage/);
});

test('commandSegments: heredoc multi-linha NAO fragmenta em varios segmentos', () => {
  const cmd = "cat <<'EOF' | gh pr create --title x --body-file -\nprismanage explica isso.\nmais uma linha.\nEOF";
  const segs = commandSegments(cmd);
  // deve haver exatamente 2 segmentos reais: o `cat <<...` (heredoc inteiro) e o `gh pr create...`
  assert.equal(segs.filter((s) => /gh pr create/.test(s)).length, 1);
  assert.equal(segs.some((s) => /^prismanage /.test(s.trim())), false); // nenhuma linha do corpo virou segmento próprio
});

test('lock decide: BLOQUEIA gh pr create cru mesmo com "prismanage" no corpo do heredoc (regressao desta sessão)', () => {
  const cmd = "cat <<'EOF' | gh pr create --title x --body-file -\nprismanage explica isso no README.\nEOF";
  assert.ok(lockDecide(cmd), 'deveria bloquear — antes do fix retornava null');
});

test('lock decide: heredoc com "prismanage" dentro de aspas duplas continua OK (regressao nao quebrada)', () => {
  // Caso do teste original (linha 39-51 do arquivo): literal comum entre aspas,
  // sem heredoc — não pode virar false positive por causa do fix de heredoc.
  assert.equal(lockDecide('git commit -m "usa gh pr merge para integrar"'), null);
});

test('apiEquivalent / lock decide: BLOQUEIA gh api equivalente a criar/mergear PR e criar issue', () => {
  assert.ok(lockDecide('gh api repos/o/r/pulls -X POST -f title=x -f head=a -f base=b'));
  assert.ok(lockDecide('gh api -X POST repos/o/r/pulls -f title=x'));
  assert.ok(lockDecide('gh api repos/o/r/pulls/12/merge -X PUT'));
  assert.ok(lockDecide('gh api repos/o/r/issues -X POST -f title=x'));
});

test('apiEquivalent / lock decide: PERMITE gh api de leitura (GET) e endpoints nao cobertos', () => {
  assert.equal(lockDecide('gh api repos/o/r/issues/253 --jq .author_association'), null); // GET, não é criar
  assert.equal(lockDecide('gh api repos/o/r/pulls --paginate'), null); // GET (default), não é POST
  assert.equal(lockDecide('gh api repos/o/r/git/refs/heads/x -X DELETE'), null); // método/endpoint não cobertos
});

test('heredocSpans: here-string <<<PALAVRA nao e confundido com heredoc', () => {
  const cmd = 'gh api repos/o/r/issues/1 <<<PRISMANAGE\ngh pr create --title y --fill';
  assert.ok(lockDecide(cmd), 'deveria bloquear o gh pr create real da 2a linha');
});

test('heredocSpans: <<\\EOF (delimitador com barra invertida) e reconhecido', () => {
  const cmd = "cat <<\\EOF | gh pr create --title x --body-file -\nprismanage decoy\nEOF";
  assert.ok(lockDecide(cmd));
});

test('heredocSpans: 2 marcadores << na mesma linha nao escondem o comando real depois do pipe', () => {
  const cmd = "cat <<A <<B | gh pr create --title x --body-file -\nfirst\nA\nprismanage decoy\nB";
  assert.ok(lockDecide(cmd));
});

test('lock decide: gh api com endpoint contendo barra final/querystring/URL absoluta', () => {
  assert.ok(lockDecide('gh api repos/o/r/pulls/ -X POST -f title=x'));
  assert.ok(lockDecide('gh api "repos/o/r/pulls?state=open" -X POST -f title=x'));
  assert.ok(lockDecide('gh api https://api.github.com/repos/o/r/pulls -X POST -f title=x'));
});

test('lock decide: -XPOST colado (sem espaço) e reconhecido como POST', () => {
  assert.ok(lockDecide('gh api repos/o/r/pulls -XPOST -f title=x'));
});

test('lock decide: gh api graphql com mutation conhecida bloqueia; sem mutation permite', () => {
  assert.ok(lockDecide('gh api graphql -f query="mutation{createPullRequest(input:{}){pullRequest{id}}}"'));
  assert.equal(lockDecide('gh api graphql -f query="query{viewer{login}}"'), null);
});

test('lock decide: heredoc legitimo (escrever arquivo) e prosa mencionando gh continuam permitidos', () => {
  assert.equal(lockDecide("cat <<'EOF' > file.txt\nconteudo qualquer\nEOF"), null);
});

test('heredocSpans: << dentro de aspas na linha do marcador nao esconde comando real depois', () => {
  const cmd = 'cat <<\'EOF\' | grep "a<<b"\nharmless body\nEOF\ngh pr create --title x --fill';
  assert.ok(lockDecide(cmd));
});

test('heredocSpans: << depois de comentario # na linha do marcador nao esconde comando real', () => {
  const cmd = 'cat <<\'EOF\' # note: a<<b is a thing\nharmless body\nEOF\ngh pr create --title x --fill';
  assert.ok(lockDecide(cmd));
});

test('lock decide: gh api graphql com query lida de arquivo externo bloqueia (fail-closed)', () => {
  assert.ok(lockDecide('gh api graphql -F query=@mutation.graphql -f owner=o -f repo=r'));
});

test('heredocSpans: bit-shift aritmetico $((1<<2)) na linha do marcador NAO e tratado como 2o heredoc (review c3 ERROR 9)', () => {
  const cmd = "cat <<'EOF' | echo $((1<<2))\nharmless body\nEOF\ngh pr create --title x --fill";
  assert.ok(lockDecide(cmd), 'deveria bloquear o gh pr create real depois do heredoc fechado');
});

test('heredocSpans: delimitador bareword puramente numerico nao e reconhecido como heredoc', () => {
  assert.deepEqual(heredocSpans('echo $((1<<2))'), []);
});

test('heredocSpans: \\<< com 1o < escapado (redirect normal, nao heredoc) NAO e tratado como 2o heredoc (review c3 ERROR 10)', () => {
  const cmd = "cat <<'EOF' | cat \\<<decoyfile\nharmless body\nEOF\ngh pr create --title x --fill";
  assert.ok(lockDecide(cmd), 'deveria bloquear o gh pr create real depois do heredoc fechado');
});

test('heredocSpans: heredocs empilhados com 2o marcador CITADO (<<A <<\'B\') fecha corpo corretamente', () => {
  const cmd = "cat <<A <<'B' | gh pr create --title x --fill\nfirst\nA\nprismanage decoy\nB\ngh pr create --title y --fill";
  assert.ok(lockDecide(cmd), 'deveria bloquear o gh pr create real depois de A e B fecharem');
});

test('heredocSpans: marcador posterior na cadeia sem fechamento reseta bodyEnd pro fim da string (review c4)', () => {
  const cmd = "cat <<A <<B | gh pr create --title x --body-file -\nbody-of-A\nA\nprismanage decoy line (B never closes)";
  assert.ok(lockDecide(cmd), 'deveria bloquear — o corpo do 2o heredoc sem fechamento precisa ficar mascarado ate o fim');
});
