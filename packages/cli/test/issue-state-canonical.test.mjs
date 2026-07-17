/**
 * test/issue-state-canonical.test.mjs — Estado CANÔNICO da issue (open/closed) (node --test)
 *
 * REGRESSÃO #95 (state drift): a issue #95 foi fechada em 2026-07-15 e voltou a
 * ser reportada como executável/In Progress em 2026-07-17 — o state open/closed
 * (fonte de verdade do GitHub) não chegava às superfícies de leitura (checks,
 * sync start, context). Causou o PR #113 conflitante e um ciclo
 * worktree+implementor desperdiçado. Recorreu 2×.
 *
 * Este teste trava o contrato pós-fix (#161 / spec sync-fluxo-fixes):
 *   - pipelineStateOf: derivação DRY do estado do pipeline (label pipeline:*)
 *   - requireOpenIssue: gate que recusa issue CLOSED (fail-open se state ausente)
 *   - partitionBoardDrift: detecta item CLOSED marcado In Progress no board
 *   - QUEUE_ISSUE_STATE: CLOSED nunca entra na fila
 *
 * Tudo puro — sem rede.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { pipelineStateOf } from '../src/github/lib/playbook.mjs';
import { requireOpenIssue } from '../src/github/lib/plugin-kit.mjs';
import { partitionBoardDrift } from '../src/github/check/context.mjs';
import { QUEUE_ISSUE_STATE } from '../src/github/check/queue.mjs';

// ─── pipelineStateOf (E2) ────────────────────────────────────────────────────

test('pipelineStateOf: extrai estado da label pipeline:*', () => {
  assert.equal(pipelineStateOf(['pipeline:implementing', 'bug']), 'implementing');
});

test('pipelineStateOf: primeira pipeline:* vence (ordem preservada)', () => {
  assert.equal(pipelineStateOf(['pipeline:review', 'pipeline:implementing']), 'review');
});

test('pipelineStateOf: sem label pipeline:* ⇒ null', () => {
  assert.equal(pipelineStateOf(['bug', 'docs']), null);
  assert.equal(pipelineStateOf([]), null);
});

test('pipelineStateOf: defensivo contra null/undefined', () => {
  assert.equal(pipelineStateOf(null), null);
  assert.equal(pipelineStateOf(undefined), null);
});

// ─── requireOpenIssue (E3) ───────────────────────────────────────────────────

test('requireOpenIssue: CLOSED ⇒ fail com issue_state e fix_hint da fila', () => {
  const res = requireOpenIssue({ number: 95, state: 'closed' }, 'check playbook');
  assert.ok(res.fail, 'deve retornar fail para issue CLOSED');
  assert.equal(res.fail.ok, false);
  assert.equal(res.fail.issue_state, 'closed');
  assert.match(res.fail.message, /CLOSED/);
  assert.match(res.fail.message, /#95/);
  assert.match(res.fail.fix_hint ?? '', /github check queue/);
});

test('requireOpenIssue: OPEN ⇒ {} (sem fail)', () => {
  assert.deepEqual(requireOpenIssue({ number: 95, state: 'open' }, 'check playbook'), {});
});

test('requireOpenIssue: state ausente ⇒ fail-open {} (nunca bloqueia sem confirmação)', () => {
  assert.deepEqual(requireOpenIssue({ number: 95 }, 'check playbook'), {});
  assert.deepEqual(requireOpenIssue({}, 'check playbook'), {});
});

// ─── partitionBoardDrift (E6) ────────────────────────────────────────────────

test('partitionBoardDrift: item CLOSED vai p/ drift; OPEN fica em active', () => {
  const items = [{ number: '#95', title: 'X' }, { number: '#31', title: 'Y' }];
  const stateOf = (n) => (n === 95 ? 'closed' : 'open');
  const { active, drift } = partitionBoardDrift(items, stateOf);
  assert.equal(active.length, 1);
  assert.equal(drift.length, 1);
  assert.equal(boardNum(active[0]), 31);
  assert.equal(boardNum(drift[0]), 95);
});

test('partitionBoardDrift: unknown fica em active (fail-open, nunca acusa drift sem confirmar)', () => {
  const items = [{ number: '#42', title: '?' }];
  const { active, drift } = partitionBoardDrift(items, () => 'unknown');
  assert.equal(active.length, 1);
  assert.equal(drift.length, 0);
});

test('partitionBoardDrift: item sem número parseável fica em active', () => {
  const items = [{ number: '(draft)', title: 'sem número' }];
  const { active, drift } = partitionBoardDrift(items, () => 'closed');
  assert.equal(active.length, 1);
  assert.equal(drift.length, 0);
});

test('partitionBoardDrift: vazio/null ⇒ active e drift vazios', () => {
  assert.deepEqual(partitionBoardDrift([], () => 'closed'), { active: [], drift: [] });
  assert.deepEqual(partitionBoardDrift(null, () => 'closed'), { active: [], drift: [] });
});

// ─── QUEUE_ISSUE_STATE (E7) ──────────────────────────────────────────────────

test('QUEUE_ISSUE_STATE: fila exclui CLOSED (contrato travado)', () => {
  assert.equal(QUEUE_ISSUE_STATE, 'open');
});

// ─── helper local ────────────────────────────────────────────────────────────

function boardNum(t) {
  return Number(String(t?.number ?? '').replace(/^#/, ''));
}
