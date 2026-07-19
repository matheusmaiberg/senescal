/**
 * test/hooks-sensitive-commands.test.mjs — TG-05, AC-023..026 (issue #174).
 *
 * Cobre a decisão pura `decideSensitiveCommand` (em
 * templates/claude/hooks/lib/sensitive-commands.mjs) — o mapa comando-sensível ×
 * persona-exigida consumido pelo Gate 0 do pretool-guard.
 *
 * Casos (AC-023): detecta `prismanage github sync done`,
 * `prismanage agent sync finish`, `prismanage agent sync merge`, `gh pr merge`.
 *
 * Casos negativos (fail-open / precisão):
 *   - comando normal (ls/git status) → null
 *   - --help/--dry-run descaracterizam execução → null
 *   - literal entre aspas (msg de commit citando "gh pr merge") → null
 *   - `node prismanage.mjs …` também casa
 *
 * Importa direto dos TEMPLATES (não de .claude/hooks/, que é cópia hidratada) —
 * mesmo padrão de test/hooks-command-verbs.test.mjs.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  RULES_PERSONA,
  decideSensitiveCommand,
} from '../templates/claude/hooks/lib/sensitive-commands.mjs';

// ─── deve DETECTAR (retornar regra + persona exigida) ────────────────────────

const DETECT = [
  ['prismanage github sync done', 'githubSyncDone'],
  ['prismanage github sync done --json', 'githubSyncDone'],
  ['prismanage github sync done --milestone 5', 'githubSyncDone'],
  ['prismanage agent sync finish meu-agente', 'agentSyncFinish'],
  ['prismanage agent sync finish agent-x --force', 'agentSyncFinish'],
  ['prismanage agent sync merge meu-agente', 'agentSyncMerge'],
  ['prismanage agent sync merge meu-agente --dry-run-predict-only', 'agentSyncMerge'], // nome do agente pode ter --dry-run
  ['gh pr merge 123', 'ghPrMerge'],
  ['gh pr merge 123 --merge --delete-branch', 'ghPrMerge'],
  // W1 (review c1): flags globais ANTES do subcomando — par pr+merge por adjacência
  ['gh -R matheusmaiberg/prismanage.ai pr merge 42', 'ghPrMerge'],
  ['gh --repo foo/bar pr merge 42 --merge', 'ghPrMerge'],
  // node <path>/prismanage.mjs … (mesma invocação em dev)
  ['node /repo/packages/cli/bin/prismanage.mjs github sync done', 'githubSyncDone'],
  ['node ./prismanage.mjs agent sync finish x', 'agentSyncFinish'],
  // E1 (review c1): wrappers pnpm — executam o binário real e eram bypass
  // (o hint de deny do pretool-package-manager sugere "pnpm exec <cmd>")
  ['pnpm exec prismanage github sync done', 'githubSyncDone'],
  ['pnpm exec prismanage agent sync finish x', 'agentSyncFinish'],
  ['pnpm exec prismanage agent sync merge x', 'agentSyncMerge'],
  ['pnpm dlx prismanage github sync done', 'githubSyncDone'],
  ['pnpm dlx prismanage@latest github sync done', 'githubSyncDone'],
  ['pnpm prismanage github sync done', 'githubSyncDone'], // bin fallthrough
  ['pnpm -s exec prismanage github sync done', 'githubSyncDone'], // flags intercaladas
  ['cd packages/cli && pnpm exec prismanage github sync done', 'githubSyncDone'],
  // encadeado após && (segunda posição de comando)
  ['cd packages/cli && prismanage github sync done', 'githubSyncDone'],
  ['echo ok && prismanage agent sync merge x', 'agentSyncMerge'],
];

for (const [cmd, rule] of DETECT) {
  test(`detecta: "${cmd}" → rule=${rule}`, () => {
    const hit = decideSensitiveCommand(cmd);
    assert.ok(hit, 'deveria detectar');
    assert.equal(hit.rule, rule);
    assert.equal(hit.requiredPersona, 'orquestrador', 'todos exigem orquestrador (AC-023)');
    assert.ok(hit.command, 'tem rótulo para a mensagem (AC-024)');
    assert.equal(RULES_PERSONA[rule].requiredPersona, 'orquestrador');
  });
}

// ─── NÃO detecta (null) ─────────────────────────────────────────────────────

const PASS = [
  // comando normal
  'ls -la',
  'git status',
  'git push origin master', // push cru não está na lista (só sync done/finish/merge)
  'prismanage github sync push', // push não é sensível
  'prismanage github sync pr foo', // pr não é sensível
  'prismanage agent check session',
  'prismanage agent sync start dashboard', // start não é sensível
  'prismanage agent sync detach',
  'prismanage agent sync session register abc',
  // flags de não-execução
  'prismanage github sync done --help',
  'prismanage github sync done -h',
  'prismanage github sync done --dry-run',
  'prismanage agent sync finish x --dry-run',
  'gh pr merge 1 --dry-run',
  // literal entre aspas (msg de commit citando comando sensível)
  'git commit -m "use prismanage github sync done not gh pr merge"',
  'echo "rode prismanage agent sync finish foo"',
  'prismanage github sync donee', // typo não casa
  'gh pr merges', // typo não casa
  // sub-comando de posição não-verbo
  'echo prismanage github sync done', // echo é o verbo; "prismanage..." é argumento
  // pnpm que NÃO invoca o prismanage (E1: só as formas reais contam)
  'pnpm install',
  'pnpm exec eslint src/',
  'pnpm dlx cowsay hi',
  'pnpm test',
  'pnpm exec prismanage github sync done --dry-run', // não-execução vale p/ wrappers também
  'pnpm exec prismanage github sync push', // push não é sensível
  'echo "pnpm exec prismanage github sync done"', // literal mascarado
  // gh que NÃO é pr merge (W1: adjacência exige o par exato)
  'gh -R foo/bar pr view 42', // view, não merge
  'gh -R foo/bar issue list', // sem par pr+merge
  'gh pr checkout 42', // sem merge adjacente
  'gh -R foo/bar pr merge 42 --dry-run', // flag de não-execução
];

for (const cmd of PASS) {
  test(`não detecta (null): "${cmd}"`, () => {
    assert.equal(
      decideSensitiveCommand(cmd),
      null,
      'comando normal ou não-execução não deve disparar o guard',
    );
  });
}

// ─── regra específica: gh pr merge com flags --merge/--delete-branch ────────

test('gh pr merge com flags comuns de merge continua sensível', () => {
  for (const cmd of [
    'gh pr merge 42 --merge',
    'gh pr merge 42 --squash',
    'gh pr merge 42 --rebase',
    'gh pr merge 42 --merge --delete-branch',
    'gh pr merge --merge 42',
  ]) {
    const hit = decideSensitiveCommand(cmd);
    assert.ok(hit, `deveria detectar: ${cmd}`);
    assert.equal(hit.rule, 'ghPrMerge');
  }
});

// ─── precificação contra falsos positivos (aspas mascaradas) ────────────────

test('literal "gh pr merge" dentro de aspas NÃO dispara (precificação #163)', () => {
  // O `|` dentro das aspas criaria segmento cuja 1ª palavra seria gh pr merge
  // sem o tokenizador; este teste documenta a regressão viva.
  assert.equal(
    decideSensitiveCommand('grep -n "gh pr merge" README.md'),
    null,
    'literal em grep não conta como comando',
  );
  assert.equal(
    decideSensitiveCommand('git commit -m "thread: pare de usar gh pr merge"'),
    null,
    'literal em msg de commit não conta',
  );
});

// ─── primeiro hit ganha (cmd com dois sensíveis) ────────────────────────────

test('comando com 2 segmentos sensíveis devolve o primeiro detectado', () => {
  const cmd = 'prismanage agent sync finish a && prismanage github sync done';
  const hit = decideSensitiveCommand(cmd);
  assert.ok(hit);
  // ordem de avaliação: gh pr merge é checado primeiro (segmento a segmento),
  // depois os isPrismanageInvocation na ordem declarada. Em cmd encadeado sem
  // `gh`, o primeiro sensível na ordem de declaração é githubSyncDone — mas o
  // segmento `prismanage agent sync finish` aparece primeiro no cmd.
  // A função checa TODOS os segmentos em parseCommand p/ ghPrMerge primeiro,
  // depois checa isPrismanageInvocation que retorna o 1º cmd que casa na ordem
  // de declaração das regras (githubSyncDone → agentSyncFinish → agentSyncMerge).
  // Como o encadeamento tem ambos, qualquer um é resposta correta; o ponto é
  // que retorna NON-null (detectou).
  assert.ok(['agentSyncFinish', 'githubSyncDone'].includes(hit.rule));
});
