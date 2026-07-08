/**
 * test/context.test.mjs — Classificação de gravidade do github check context (issue #27)
 *
 * Testa as funções puras que enriquecem contagens cruas com interpretação:
 *   friendlyBotName · classifyReview · summarizeReviews · annotateCiErrors ·
 *   ciSummaryLabel · isMergeReadyState
 *
 * Zero rede — funções puramente determinísticas.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  friendlyBotName,
  classifyReview,
  summarizeReviews,
  annotateCiErrors,
  ciSummaryLabel,
  isMergeReadyState,
} from '../src/github/check/context.mjs';

// ─── friendlyBotName ───────────────────────────────────────────────────────────

test('friendlyBotName: reconhece bots conhecidos e limpa o sufixo [bot]', () => {
  assert.equal(friendlyBotName('cloudflare-workers-and-pages[bot]'), 'Cloudflare');
  assert.equal(friendlyBotName('github-actions[bot]'), 'GitHub Actions');
  assert.equal(friendlyBotName('dependabot[bot]'), 'Dependabot');
  assert.equal(friendlyBotName('algum-outro[bot]'), 'algum-outro');
  assert.equal(friendlyBotName(null), 'bot');
});

// ─── classifyReview ──────────────────────────────────────────────────────────

test('classifyReview: bot por user.type é não-bloqueante', () => {
  const c = classifyReview({ state: 'COMMENTED', body: 'deploy ok', user: { login: 'cloudflare-workers-and-pages[bot]', type: 'Bot' } });
  assert.equal(c.kind, 'bot');
  assert.equal(c.blocking, false);
  assert.equal(c.botName, 'Cloudflare');
});

test('classifyReview: bot por login [bot] mesmo sem type', () => {
  const c = classifyReview({ body: 'x', user: { login: 'github-actions[bot]' } });
  assert.equal(c.kind, 'bot');
  assert.equal(c.blocking, false);
});

test('classifyReview: humano com CHANGES_REQUESTED é bloqueante', () => {
  const c = classifyReview({ state: 'CHANGES_REQUESTED', body: 'ajuste isso', user: { login: 'dev', type: 'User' } });
  assert.equal(c.kind, 'humano');
  assert.equal(c.blocking, true);
});

test('classifyReview: pr-reviewer needs_fixes é bloqueante', () => {
  const body = '## 🔍 Review c1 — pr-reviewer · opus — needs_fixes\n\nbug X';
  const c = classifyReview({ state: 'COMMENTED', body, user: { login: 'orquestrador', type: 'User' } });
  assert.equal(c.kind, 'pr-reviewer');
  assert.equal(c.blocking, true);
});

test('classifyReview: pr-reviewer detectado com assinatura/modelo NÃO-default (regressão #27)', () => {
  // Header assinado com persona custom + modelo sonnet (config-overridável) — o HEADER_RE
  // canônico casa qualquer assinatura no grupo 2; não pode rebaixar p/ humano não-bloqueante.
  const body = '## 🔍 Review c1 — Revisor Chefe · sonnet — needs_fixes\n\nbug Y';
  const c = classifyReview({ state: 'COMMENTED', body, user: { login: 'kimi', type: 'User' } });
  assert.equal(c.kind, 'pr-reviewer');
  assert.equal(c.blocking, true);
});

test('classifyReview: pr-reviewer approve NÃO é bloqueante', () => {
  const body = '## 🔍 Review c2 — pr-reviewer · opus — approve\n\nok';
  const c = classifyReview({ body, user: { login: 'orquestrador' } });
  assert.equal(c.kind, 'pr-reviewer');
  assert.equal(c.blocking, false);
});

test('classifyReview: comentário humano simples não bloqueia', () => {
  const c = classifyReview({ body: 'boa!', user: { login: 'dono', type: 'User' } });
  assert.equal(c.kind, 'humano');
  assert.equal(c.blocking, false);
});

// ─── summarizeReviews ────────────────────────────────────────────────────────

test('summarizeReviews: lista vazia → "sem reviews"', () => {
  const s = summarizeReviews([]);
  assert.equal(s.label, 'sem reviews');
  assert.equal(s.blocking, false);
  assert.equal(s.count, 0);
});

test('summarizeReviews: 1 review de bot Cloudflare → não-bloqueante nomeado', () => {
  const s = summarizeReviews([
    { state: 'COMMENTED', body: 'deploy ok', user: { login: 'cloudflare-workers-and-pages[bot]', type: 'Bot' } },
  ]);
  assert.equal(s.count, 1);
  assert.equal(s.blocking, false);
  assert.equal(s.label, '1 review (Cloudflare·não-bloq)');
});

test('summarizeReviews: mistura pr-reviewer bloqueante + humano marca ✗ e blocking', () => {
  const s = summarizeReviews([
    { body: '## 🔍 Review c1 — pr-reviewer · opus — reject\n', user: { login: 'orq' } },
    { state: 'COMMENTED', body: 'comentário', user: { login: 'dev', type: 'User' } },
  ]);
  assert.equal(s.count, 2);
  assert.equal(s.blocking, true);
  assert.equal(s.label, '2 reviews (pr-reviewer ✗ · humano)');
});

// ─── annotateCiErrors ────────────────────────────────────────────────────────

test('annotateCiErrors: branch fora do conjunto vivo é stale', () => {
  const live = new Set(['master', 'feat/issue-27']);
  const out = annotateCiErrors(
    [
      { name: 'CI', branch: 'agent/676', url: 'u1' },
      { name: 'CI', branch: 'master', url: 'u2' },
      { name: 'CI', branch: 'feat/issue-27', url: 'u3' },
    ],
    live,
  );
  assert.equal(out[0].stale, true);
  assert.equal(out[1].stale, false);
  assert.equal(out[2].stale, false);
});

test('annotateCiErrors: aceita iterable além de Set e não marca branch vazia', () => {
  const out = annotateCiErrors([{ name: 'CI', branch: '', url: 'u' }], ['master']);
  assert.equal(out[0].stale, false); // branch vazia não é presumida stale
});

// ─── ciSummaryLabel ──────────────────────────────────────────────────────────

test('ciSummaryLabel: vazio → "CI ok"', () => {
  assert.equal(ciSummaryLabel([]), 'CI ok');
});

test('ciSummaryLabel: todas stale', () => {
  assert.equal(ciSummaryLabel([{ stale: true }, { stale: true }, { stale: true }]), '3 CI err (stale)');
});

test('ciSummaryLabel: todas reais', () => {
  assert.equal(ciSummaryLabel([{ stale: false }]), '1 CI err');
});

test('ciSummaryLabel: mistura real + stale', () => {
  assert.equal(ciSummaryLabel([{ stale: false }, { stale: true }, { stale: true }]), '1 CI err + 2 stale');
});

// ─── isMergeReadyState ───────────────────────────────────────────────────────

test('isMergeReadyState: só "clean" é pronto p/ merge', () => {
  assert.equal(isMergeReadyState('clean'), true);
  assert.equal(isMergeReadyState('blocked'), false);
  assert.equal(isMergeReadyState('behind'), false);
  assert.equal(isMergeReadyState('dirty'), false);
  assert.equal(isMergeReadyState('unknown'), false);
  assert.equal(isMergeReadyState(null), false);
  assert.equal(isMergeReadyState(undefined), false);
});
