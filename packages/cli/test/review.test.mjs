/**
 * test/review.test.mjs — Header/regex genéricos de github/sync/review.mjs (#persona)
 *
 * Foco: o header deixou de ser hardcoded ("pr-reviewer · opus") e passou a
 * aceitar qualquer assinatura resolvida (renderActor(role) ou nome de persona).
 * A regex nova (HEADER_RE) precisa ser um SUPERSET estrito da antiga — comentários
 * já postados no formato literal antigo continuam casando, sem migração de dados.
 * Zero dependência de rede/auth — só as funções puras exportadas.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { reviewHeader, reviewMarker, HEADER_RE, replaceVerdictInHeader, reviewNextCommand } from '../src/github/sync/review.mjs';

// ─── reviewHeader ───────────────────────────────────────────────────────────────

test('reviewHeader: com o rótulo genérico de ator (comportamento de hoje) produz o literal antigo', () => {
  assert.equal(
    reviewHeader(1, 'approve', 'pr-reviewer · opus'),
    '## 🔍 Review c1 — pr-reviewer · opus — approve',
  );
});

test('reviewHeader: com nome de persona real produz header com o nome', () => {
  assert.equal(
    reviewHeader(2, 'needs_fixes', 'Beatriz Lima (Revisora de Qualidade)'),
    '## 🔍 Review c2 — Beatriz Lima (Revisora de Qualidade) — needs_fixes',
  );
});

// ─── reviewMarker (inalterado) ──────────────────────────────────────────────────

test('reviewMarker: formato inalterado', () => {
  assert.equal(reviewMarker(3), '<!-- senescal:review c3 -->');
});

// ─── HEADER_RE — regressão: continua casando o literal antigo ─────────────────

test('HEADER_RE (regressão): casa o header literal antigo "pr-reviewer · opus"', () => {
  const oldHeader = '## 🔍 Review c1 — pr-reviewer · opus — approve';
  const m = oldHeader.match(HEADER_RE);
  assert.ok(m, 'a regex nova deve casar o formato antigo (superset estrito)');
  assert.equal(m[1], '1');
  assert.equal(m[2], 'pr-reviewer · opus');
  assert.equal(m[3], 'approve');
});

test('HEADER_RE: casa header com nome de persona (com parênteses/acentos)', () => {
  const header = '## 🔍 Review c5 — Larissa Prado (Especialista em SEO & Conteúdo) — needs_fixes';
  const m = header.match(HEADER_RE);
  assert.ok(m);
  assert.equal(m[2], 'Larissa Prado (Especialista em SEO & Conteúdo)');
  assert.equal(m[3], 'needs_fixes');
});

test('HEADER_RE: reconhece os 3 verdicts válidos', () => {
  for (const v of ['approve', 'needs_fixes', 'reject']) {
    const header = `## 🔍 Review c1 — qualquer coisa — ${v}`;
    assert.ok(HEADER_RE.test(header), `deveria casar verdict "${v}"`);
  }
});

// ─── replaceVerdictInHeader — regressão + novo comportamento ───────────────────

test('replaceVerdictInHeader (regressão): body no formato antigo — atualiza verdict, preserva assinatura antiga', () => {
  const oldBody = '## 🔍 Review c1 — pr-reviewer · opus — needs_fixes\n<!-- senescal:review c1 -->\n\nfindings...';
  const updated = replaceVerdictInHeader(oldBody, 1, 'approve');
  assert.equal(
    updated,
    '## 🔍 Review c1 — pr-reviewer · opus — approve\n<!-- senescal:review c1 -->\n\nfindings...',
  );
});

test('replaceVerdictInHeader: body assinado por persona — atualiza verdict, preserva o nome real', () => {
  const body = '## 🔍 Review c2 — Beatriz Lima (Revisora de Qualidade) — needs_fixes\n<!-- senescal:review c2 -->\n\nfindings...';
  const updated = replaceVerdictInHeader(body, 2, 'approve');
  assert.equal(
    updated,
    '## 🔍 Review c2 — Beatriz Lima (Revisora de Qualidade) — approve\n<!-- senescal:review c2 -->\n\nfindings...',
  );
});

test('replaceVerdictInHeader: body sem header reconhecível retorna inalterado (sem lançar)', () => {
  const body = 'comentário qualquer sem header de review\n\nblá blá';
  assert.equal(replaceVerdictInHeader(body, 1, 'approve'), body);
});

test('replaceVerdictInHeader: só substitui a primeira linha, preserva o resto do corpo', () => {
  const body = '## 🔍 Review c1 — X · opus — reject\n<!-- senescal:review c1 -->\n\nmuitas\nlinhas\nde findings';
  const updated = replaceVerdictInHeader(body, 1, 'approve');
  assert.ok(updated.startsWith('## 🔍 Review c1 — X · opus — approve\n'));
  assert.ok(updated.endsWith('muitas\nlinhas\nde findings'));
});

// ─── reviewNextCommand (#515) — decisão pura; o probe findPR do run() é rede ──

test('reviewNextCommand approve com PR aberto: aponta p/ sync done com o título, sem sync pr', () => {
  const cmd = reviewNextCommand({
    verdict: 'approve', cycleNum: 1, issueNumber: 455,
    issueTitle: 'next_command pós-approve defasado', url: 'https://example/c1', hasOpenPr: true,
  });
  assert.equal(cmd, 'senescal github sync done "next_command pós-approve defasado"');
  assert.ok(cmd.includes('sync done'));
  assert.ok(!cmd.includes('sync pr'));
});

test('reviewNextCommand approve sem PR aberto: mantém push && pr', () => {
  const cmd = reviewNextCommand({
    verdict: 'approve', cycleNum: 1, issueNumber: 455,
    issueTitle: 'qualquer título', url: 'https://example/c1', hasOpenPr: false,
  });
  assert.equal(cmd, 'senescal github sync push && senescal github sync pr');
});

test('reviewNextCommand approve com PR aberto e sem título: alvo é o número da issue', () => {
  const cmd = reviewNextCommand({
    verdict: 'approve', cycleNum: 2, issueNumber: 455,
    url: 'https://example/c2', hasOpenPr: true,
  });
  assert.equal(cmd, 'senescal github sync done 455');
});

test('reviewNextCommand needs_fixes: inalterado (despacha fixer p/ a URL do comentário)', () => {
  const cmd = reviewNextCommand({
    verdict: 'needs_fixes', cycleNum: 3, issueNumber: 455,
    issueTitle: 'qualquer', url: 'https://example/c3', hasOpenPr: true,
  });
  assert.equal(cmd, 'Agent(github-implementor): "leia o comentário review c3 da issue #455 em https://example/c3 e aplique as correções"');
});

test('reviewNextCommand reject: inalterado (retorna ao spec-planner)', () => {
  const cmd = reviewNextCommand({
    verdict: 'reject', cycleNum: 1, issueNumber: 455,
    issueTitle: 'qualquer', url: 'https://example/c1', hasOpenPr: false,
  });
  assert.equal(cmd, 'Agent(spec-planner): re-especifique a issue #455 — review c1 rejeitou a implementação');
});
