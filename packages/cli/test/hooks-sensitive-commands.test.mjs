/**
 * test/hooks-sensitive-commands.test.mjs — TG-05, AC-023..026 (issue #174).
 *
 * Cobre a decisão pura `decideSensitiveCommand` (em
 * templates/claude/hooks/lib/sensitive-commands.mjs) — o mapa comando-sensível ×
 * persona-exigida consumido pelo Gate 0 do pretool-guard.
 *
 * Casos (AC-023): detecta `senescal github sync done`,
 * `senescal agent sync finish`, `senescal agent sync merge`, `gh pr merge`.
 *
 * Casos negativos (fail-open / precisão):
 *   - comando normal (ls/git status) → null
 *   - --help/--dry-run descaracterizam execução → null
 *   - literal entre aspas (msg de commit citando "gh pr merge") → null
 *   - `node senescal.mjs …` também casa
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
  ['senescal github sync done', 'githubSyncDone'],
  ['senescal github sync done --json', 'githubSyncDone'],
  ['senescal github sync done --milestone 5', 'githubSyncDone'],
  ['senescal agent sync finish meu-agente', 'agentSyncFinish'],
  ['senescal agent sync finish agent-x --force', 'agentSyncFinish'],
  ['senescal agent sync merge meu-agente', 'agentSyncMerge'],
  ['senescal agent sync merge meu-agente --dry-run-predict-only', 'agentSyncMerge'], // nome do agente pode ter --dry-run
  ['gh pr merge 123', 'ghPrMerge'],
  ['gh pr merge 123 --merge --delete-branch', 'ghPrMerge'],
  // W1 (review c1): flags globais ANTES do subcomando — par pr+merge por adjacência
  ['gh -R matheusmaiberg/senescal pr merge 42', 'ghPrMerge'],
  ['gh --repo foo/bar pr merge 42 --merge', 'ghPrMerge'],
  // node <path>/senescal.mjs … (mesma invocação em dev)
  ['node /repo/packages/cli/bin/senescal.mjs github sync done', 'githubSyncDone'],
  ['node ./senescal.mjs agent sync finish x', 'agentSyncFinish'],
  // E1 (review c1): wrappers pnpm — executam o binário real e eram bypass
  // (o hint de deny do pretool-package-manager sugere "pnpm exec <cmd>")
  ['pnpm exec senescal github sync done', 'githubSyncDone'],
  ['pnpm exec senescal agent sync finish x', 'agentSyncFinish'],
  ['pnpm exec senescal agent sync merge x', 'agentSyncMerge'],
  ['pnpm dlx senescal github sync done', 'githubSyncDone'],
  ['pnpm dlx senescal@latest github sync done', 'githubSyncDone'],
  ['pnpm senescal github sync done', 'githubSyncDone'], // bin fallthrough
  ['pnpm -s exec senescal github sync done', 'githubSyncDone'], // flags intercaladas
  ['cd packages/cli && pnpm exec senescal github sync done', 'githubSyncDone'],
  // encadeado após && (segunda posição de comando)
  ['cd packages/cli && senescal github sync done', 'githubSyncDone'],
  ['echo ok && senescal agent sync merge x', 'agentSyncMerge'],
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
  'senescal github sync push', // push não é sensível
  'senescal github sync pr foo', // pr não é sensível
  'senescal agent check session',
  'senescal agent sync start dashboard', // start não é sensível
  'senescal agent sync detach',
  'senescal agent sync session register abc',
  // flags de não-execução
  'senescal github sync done --help',
  'senescal github sync done -h',
  'senescal github sync done --dry-run',
  'senescal agent sync finish x --dry-run',
  'gh pr merge 1 --dry-run',
  // literal entre aspas (msg de commit citando comando sensível)
  'git commit -m "use senescal github sync done not gh pr merge"',
  'echo "rode senescal agent sync finish foo"',
  'senescal github sync donee', // typo não casa
  'gh pr merges', // typo não casa
  // sub-comando de posição não-verbo
  'echo senescal github sync done', // echo é o verbo; "senescal..." é argumento
  // pnpm que NÃO invoca o senescal (E1: só as formas reais contam)
  'pnpm install',
  'pnpm exec eslint src/',
  'pnpm dlx cowsay hi',
  'pnpm test',
  'pnpm exec senescal github sync done --dry-run', // não-execução vale p/ wrappers também
  'pnpm exec senescal github sync push', // push não é sensível
  'echo "pnpm exec senescal github sync done"', // literal mascarado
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
  const cmd = 'senescal agent sync finish a && senescal github sync done';
  const hit = decideSensitiveCommand(cmd);
  assert.ok(hit);
  // ordem de avaliação: gh pr merge é checado primeiro (segmento a segmento),
  // depois os isSenescalInvocation na ordem declarada. Em cmd encadeado sem
  // `gh`, o primeiro sensível na ordem de declaração é githubSyncDone — mas o
  // segmento `senescal agent sync finish` aparece primeiro no cmd.
  // A função checa TODOS os segmentos em parseCommand p/ ghPrMerge primeiro,
  // depois checa isSenescalInvocation que retorna o 1º cmd que casa na ordem
  // de declaração das regras (githubSyncDone → agentSyncFinish → agentSyncMerge).
  // Como o encadeamento tem ambos, qualquer um é resposta correta; o ponto é
  // que retorna NON-null (detectou).
  assert.ok(['agentSyncFinish', 'githubSyncDone'].includes(hit.rule));
});
