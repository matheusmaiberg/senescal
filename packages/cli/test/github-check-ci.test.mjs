import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildCiLines } from '../src/github/check/ci.mjs';

const BASE = {
  name: 'CI',
  head_branch: 'feat/issue-541',
  status: 'completed',
  html_url: 'https://github.com/matheusmaiberg/senescal/actions/runs/123',
};

const successRun = {
  ...BASE,
  conclusion: 'success',
  created_at: '2026-12-15T09:00:00Z',
  updated_at: '2026-12-15T09:00:45Z',
};

const failureRun = {
  ...BASE,
  conclusion: 'failure',
  created_at: '2026-12-15T09:00:00Z',
  updated_at: '2026-12-15T09:02:05Z',
};

const failedJobs = [
  {
    name: 'build',
    conclusion: 'failure',
    steps: [
      { name: 'checkout', conclusion: 'success' },
      { name: 'test', conclusion: 'failure' },
      { name: 'lint', conclusion: 'failure' },
    ],
  },
  {
    name: 'deploy',
    conclusion: 'success',
    steps: [{ name: 'publish', conclusion: 'success' }],
  },
];

const inProgressRun = {
  ...BASE,
  conclusion: null,
  status: 'in_progress',
  created_at: '2026-12-15T09:00:00Z',
  updated_at: '2026-12-15T09:00:30Z',
};

const semDatasRun = {
  ...BASE,
  conclusion: 'success',
  created_at: 'invalid',
  updated_at: null,
};

test('run success: linha 1 com conclusão/nome/branch/duração Ns + url', () => {
  const lines = buildCiLines(successRun);
  assert.equal(lines[0], 'CI success CI · feat/issue-541 · 45s');
  assert.equal(lines[lines.length - 1], successRun.html_url);
  assert.equal(lines.length, 2);
});

test('run failure: job falhado nomeado com steps falhados; job ok ignorado', () => {
  const lines = buildCiLines(failureRun, failedJobs);
  assert.equal(lines[0], 'CI failure CI · feat/issue-541 · 2m 5s');
  assert.ok(lines.includes('  job build — falhou'));
  assert.ok(lines.includes('    steps: test, lint'));
  assert.ok(!lines.some((l) => l.includes('deploy')));
  assert.ok(!lines.some((l) => l.includes('checkout')));
  assert.equal(lines[lines.length - 1], failureRun.html_url);
});

test('run in_progress (conclusion null): usa status na linha 1', () => {
  const lines = buildCiLines(inProgressRun);
  assert.equal(lines[0], 'CI in_progress CI · feat/issue-541 · 30s');
  assert.equal(lines[lines.length - 1], inProgressRun.html_url);
});

test('run sem datas válidas: duração omitida', () => {
  const lines = buildCiLines(semDatasRun);
  assert.equal(lines[0], 'CI success CI · feat/issue-541');
  assert.equal(lines[lines.length - 1], semDatasRun.html_url);
});

test('jobs vazio: só linha 1 + url, sem linhas de job', () => {
  const lines = buildCiLines(failureRun, []);
  assert.deepEqual(lines, [
    'CI failure CI · feat/issue-541 · 2m 5s',
    failureRun.html_url,
  ]);
});

test('bordas: duração negativa omitida, sem html_url sem linha de url, nomes ausentes → —', () => {
  // diff de -400ms: arredondaria p/ 0s se o sinal fosse checado pós-round
  const run = {
    conclusion: 'failure',
    status: 'completed',
    created_at: '2026-12-15T09:00:00.400Z',
    updated_at: '2026-12-15T09:00:00Z',
  };
  const lines = buildCiLines(run, [
    { conclusion: 'failure', steps: [{ name: 'test', conclusion: 'failure' }] },
  ]);
  assert.deepEqual(lines, [
    'CI failure — · —',
    '  job — — falhou',
    '    steps: test',
  ]);
});

test('run null/undefined → []', () => {
  assert.deepEqual(buildCiLines(null), []);
  assert.deepEqual(buildCiLines(undefined), []);
  assert.deepEqual(buildCiLines(), []);
});
