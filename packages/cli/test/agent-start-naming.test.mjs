/**
 * agent-start-naming.test.mjs — Hole agent-start-naming (milestone app-layer/f1)
 *
 * canonicalAgentName normaliza "42" → "issue-42" para que a branch do agente
 * (agent/issue-42) case com parseIssueNumberFromBranch do github sync pr.
 */
import { describe, it } from 'node:test';
import assert from 'node:assert';
import nodePath from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  canonicalAgentName,
  branchName,
  validateName,
  worktreePath,
  buildIssueWorktreeName,
  parseIssueWorktreeName,
} from '../src/agent/lib/worktree.mjs';
import { parseIssueNumberFromBranch } from '../src/github/sync/pr.mjs';
import { extractIssueNumberFromBranch } from '../src/github/sync/done.mjs';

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
  it('branch de agente com sufixo descritivo continua casando (agent/issue-42-fix)', () => {
    assert.strictEqual(parseIssueNumberFromBranch('agent/issue-42-fix'), 42);
    assert.strictEqual(parseIssueNumberFromBranch('feat/issue-42_slug'), 42);
  });
  it('zeros à esquerda: "042" canonicaliza e parseia de volta para 42', () => {
    const b = branchName(ctx, canonicalAgentName('042'));
    assert.strictEqual(b, 'agent/issue-042');
    assert.strictEqual(parseIssueNumberFromBranch(b), 42);
  });
});

// ─── validateName: nomes patológicos (traversal/separadores) ──────────────────
// Contrato de src/agent/lib/worktree.mjs:44-51 (NAME_RE + reservado). O nome vira
// segmento de path em worktrees/<nome> e sufixo de branch agent/<nome> — qualquer
// separador ou ".." escaparia da raiz de worktrees ou quebraria a branch do git.
describe('validateName', () => {
  it('rejeita traversal, separadores e caracteres fora de [a-z0-9-]', () => {
    const invalid = ['..', '../evil', 'a/b', 'a\\b', 'Foo', 'a_b', '-abc', 'a b', '.hidden', 'a.', 'a..b', 'a~b'];
    for (const name of invalid) {
      assert.notStrictEqual(validateName(name), null, `deveria rejeitar ${JSON.stringify(name)}`);
    }
  });
  it('rejeita vazio/ausente e o nome reservado de integração', () => {
    assert.notStrictEqual(validateName(''), null);
    assert.notStrictEqual(validateName(undefined), null);
    assert.match(validateName('_integration'), /reservado/i);
  });
  it('aceita nomes válidos (incl. numérico puro, pré-canonicalização)', () => {
    for (const name of ['dashboard', 'login-fix', '42', 'issue-42', 'a', '0abc']) {
      assert.strictEqual(validateName(name), null, `deveria aceitar ${JSON.stringify(name)}`);
    }
  });
});

// ─── Consistência branchName × worktreePath × canonicalAgentName ──────────────
describe('consistência branch/worktree do agent sync start', () => {
  const cliDir = nodePath.resolve(nodePath.dirname(fileURLToPath(import.meta.url)), '..');
  const wtCtx = { paths: { root: cliDir }, config: { agents: { branchPrefix: 'agent/', worktreesDir: 'worktrees' } } };

  it('nome numérico: branch e basename da worktree derivam do MESMO nome canonicalizado', () => {
    const name = canonicalAgentName('42');
    assert.strictEqual(branchName(wtCtx, name), 'agent/issue-42');
    assert.strictEqual(nodePath.basename(worktreePath(wtCtx, name)), 'issue-42');
    assert.strictEqual(nodePath.basename(nodePath.dirname(worktreePath(wtCtx, name))), 'worktrees');
  });
  it('nome comum: branch/worktree preservam o nome (sem prefixo issue-)', () => {
    const name = canonicalAgentName('dashboard');
    assert.strictEqual(branchName(wtCtx, name), 'agent/dashboard');
    assert.strictEqual(nodePath.basename(worktreePath(wtCtx, name)), 'dashboard');
  });
});

// ─── Contrato cruzado: naming do github sync start × parsers do sync pr/done ──
// `github sync start` deriva a branch com buildIssueWorktreeName (#327,
// src/github/sync/start.mjs) gerando `i<N>-<slug>`; parseIssueNumberFromBranch
// (src/github/sync/pr.mjs) delega o basename a parseIssueWorktreeName e mantém
// o legado `[/-]issue-<N>[-/_sufixo]` — logo `sync pr` resolve a issue pela
// branch que o próprio `sync start` criou, sem cair no fallback por título.
describe('contrato cruzado github sync start → sync pr', () => {
  it('branch i<N>-<slug> do github sync start é reconhecida pelo sync pr', () => {
    const branch = buildIssueWorktreeName(42, 'fix login flow');
    assert.strictEqual(branch, 'i42-fix-login-flow');
    assert.strictEqual(parseIssueNumberFromBranch(branch), 42);
  });
  it('branch i<N> (fallback sem título) do github sync start é reconhecida pelo sync pr', () => {
    const branch = buildIssueWorktreeName(42, '');
    assert.strictEqual(branch, 'i42');
    assert.strictEqual(parseIssueNumberFromBranch(branch), 42);
  });
  it('i<N>-<slug> e i<N> com prefixo <tipo>/ também casam', () => {
    assert.strictEqual(parseIssueNumberFromBranch('feat/i42-fix-login-flow'), 42);
    assert.strictEqual(parseIssueNumberFromBranch('agent/i42'), 42);
    assert.strictEqual(parseIssueNumberFromBranch('fix/i7'), 7);
  });
  it('issue-<N> puro (sem prefixo) e <tipo>/issue-<N> casam', () => {
    assert.strictEqual(parseIssueNumberFromBranch('issue-42'), 42);
    assert.strictEqual(parseIssueNumberFromBranch('feat/issue-42'), 42);
    assert.strictEqual(parseIssueNumberFromBranch('issue-42-fix'), 42);
  });
  it('falsos positivos NÃO casam: i18n-fix, idea-42, issue-x', () => {
    for (const branch of ['i18n-fix', 'idea-42', 'issue-x', 'feat/i18n-fix', 'feat/idea-42', 'feat/issue-x']) {
      assert.strictEqual(parseIssueNumberFromBranch(branch), null, `deveria ser null: ${branch}`);
    }
  });
  it('parsers de worktree/done reconhecem o naming i<N>-<slug> (consistência parcial atual)', () => {
    const wtName = buildIssueWorktreeName(42, 'fix login flow');
    assert.strictEqual(parseIssueWorktreeName(wtName), 42);
    assert.strictEqual(extractIssueNumberFromBranch(wtName), 42);
    // e o naming do agent sync start também é reconhecido pelos três parsers:
    const agentBranch = branchName(ctx, canonicalAgentName('42'));
    assert.strictEqual(extractIssueNumberFromBranch(agentBranch), 42);
    assert.strictEqual(parseIssueWorktreeName(canonicalAgentName('42')), 42);
  });
  it('extractIssueNumberFromBranch (done) aceita issue-<N>-<sufixo> no basename', () => {
    assert.strictEqual(extractIssueNumberFromBranch('feat/issue-42-fix'), 42);
    assert.strictEqual(extractIssueNumberFromBranch('agent/issue-42-fix'), 42);
    assert.strictEqual(extractIssueNumberFromBranch('issue-42-fix'), 42);
    assert.strictEqual(extractIssueNumberFromBranch('feat/issue-42_slug'), 42);
    assert.strictEqual(extractIssueNumberFromBranch('feat/i42-fix-login'), 42);
    assert.strictEqual(extractIssueNumberFromBranch('i18n-fix'), null);
    assert.strictEqual(extractIssueNumberFromBranch('idea-42'), null);
    assert.strictEqual(extractIssueNumberFromBranch('issue-x'), null);
  });
});
