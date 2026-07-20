/**
 * agent-start-naming.test.mjs — Hole agent-start-naming (milestone app-layer/f1)
 *
 * canonicalAgentName normaliza "42" → "issue-42" para que a branch do agente
 * (agent/issue-42) case com parseIssueNumberFromBranch do github sync pr.
 */
import { describe, it } from 'node:test';
import assert from 'node:assert';
import { canonicalAgentName, branchName } from '../src/agent/lib/worktree.mjs';
import { parseIssueNumberFromBranch } from '../src/github/sync/pr.mjs';

const ctx = { config: { agents: { branchPrefix: 'agent/' } } };

describe('canonicalAgentName', () => {
  it('normaliza nome puramente numérico para issue-<N>', () => {
    assert.strictEqual(canonicalAgentName('42'), 'issue-42');
    assert.strictEqual(canonicalAgentName('7'), 'issue-7');
  });
  it('passa nome não-numérico intacto', () => {
    assert.strictEqual(canonicalAgentName('dashboard'), 'dashboard');
    assert.strictEqual(canonicalAgentName('login-fix'), 'login-fix');
  });
  it('é idempotente sobre issue-<N> (sem duplo prefixo)', () => {
    assert.strictEqual(canonicalAgentName('issue-42'), 'issue-42');
  });
});

describe('integração: branch do agente casa com parseIssueNumberFromBranch', () => {
  it('agent/issue-42 (nome canonicalizado) → 42', () => {
    const b = branchName(ctx, canonicalAgentName('42'));
    assert.strictEqual(b, 'agent/issue-42');
    assert.strictEqual(parseIssueNumberFromBranch(b), 42);
  });
  it('sentinela de regressão: agent/42 (nome cru, sem canonicalizar) NÃO casa', () => {
    assert.strictEqual(parseIssueNumberFromBranch('agent/42'), null);
  });
});
