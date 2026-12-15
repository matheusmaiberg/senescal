/**
 * test/view.test.mjs — render ponta-a-ponta do kit de view (TG-07/VIEW-002/003).
 *
 * As suítes view-* exercitam as seams puras (makeTone/resolveUseColor,
 * overrides) em pipe; aqui o caminho REAL stdout.isTTY → useColor de
 * import-time (src/lib/colors.mjs) → tone/tree/progress é provado em
 * subprocesso: um shim --import seta `process.stdout.isTTY = true` antes
 * de o entry importar o kit (sondado à mão nesta issue: `node --import
 * <shim> <entry>` inverte o `useColor` — TTY imprime "\u001b[31mx",
 * pipe e TTY+NO_COLOR imprimem "x" cru). No Windows o argumento do
 * --import precisa ser file URL (pathToFileURL): path cru é rejeitado
 * pelo loader ESM (ERR_UNSUPPORTED_ESM_URL_SCHEME).
 *
 * Snapshots pipe dos dois pilotos (buildMilestoneLines/buildListLines)
 * são deepEqual literais; em TTY só presença estrutural (ANSI █/conectores),
 * sem snapshot exato — a table() mede `.length` incluindo os escapes dos
 * badges em TTY (limitação já documentada no JSDoc da table).
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import nodePath from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { buildContext } from '../src/_engine/context.mjs';

const testDir = nodePath.dirname(fileURLToPath(import.meta.url));
const CLI_ROOT = nodePath.resolve(testDir, '..');
const VIEW_URL = pathToFileURL(nodePath.join(CLI_ROOT, 'src', 'lib', 'view.mjs')).href;
const MILESTONES_URL = pathToFileURL(
  nodePath.join(CLI_ROOT, 'src', 'github', 'check', 'milestones.mjs'),
).href;
const LIST_URL = pathToFileURL(nodePath.join(CLI_ROOT, 'src', '_engine', 'list.mjs')).href;

/**
 * Roda `body` (entry temp que importa o repo por file URL e imprime JSON
 * no stdout) num subprocesso com TTY/NO_COLOR controlados.
 * tty → shim --import que seta process.stdout.isTTY antes do entry;
 * noColor → NO_COLOR=1 no env do filho; sem noColor a chave herdada é
 * deletada. Devolve { status, lines } com o JSON do stdout parseado.
 */
function runViewChild({ tty = false, noColor = false, body }) {
  const dir = fs.mkdtempSync(nodePath.join(os.tmpdir(), 'senescal-view-'));
  try {
    const entryPath = nodePath.join(dir, 'entry.mjs');
    fs.writeFileSync(entryPath, body, 'utf8');

    const args = [];
    if (tty) {
      const shimPath = nodePath.join(dir, 'shim-tty.mjs');
      fs.writeFileSync(shimPath, 'process.stdout.isTTY = true;\n', 'utf8');
      args.push('--import', pathToFileURL(shimPath).href);
    }
    args.push(entryPath);

    const env = { ...process.env };
    if (noColor) env.NO_COLOR = '1';
    else delete env.NO_COLOR;

    const result = spawnSync(process.execPath, args, {
      encoding: 'utf8',
      cwd: CLI_ROOT,
      env,
      timeout: 10_000,
    });
    const output = `stdout:\n${result.stdout ?? ''}\nstderr:\n${result.stderr ?? ''}`;
    assert.equal(result.status, 0, `filho deveria sair 0 (status=${result.status}); ${output}`);
    return { status: result.status, lines: JSON.parse(result.stdout) };
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

function assertNoAnsi(lines, label) {
  for (const line of lines) {
    // eslint-disable-next-line no-control-regex -- o teste procura o escape para garantir ausência dele em pipe
    assert.ok(!/\x1b/.test(line), `${label}: ANSI inesperado em pipe: ${JSON.stringify(line)}`);
  }
}

const toneBody = [
  `import { tone } from ${JSON.stringify(VIEW_URL)};`,
  "console.log(JSON.stringify([tone.danger('x')]));",
].join('\n');

test('tone ponta-a-ponta: TTY forçado pinta com \\x1b[31m', () => {
  const { lines } = runViewChild({ tty: true, body: toneBody });
  // eslint-disable-next-line no-control-regex -- o teste procura o escape para provar a cor em TTY
  assert.ok(/\x1b\[31m/.test(lines.join('\n')), `esperado escape de vermelho: ${JSON.stringify(lines)}`);
  assert.ok(lines[0].includes('x'));
});

test('tone ponta-a-ponta: pipe sai cru', () => {
  const { lines } = runViewChild({ body: toneBody });
  assert.deepEqual(lines, ['x']);
  assertNoAnsi(lines, 'tone pipe');
});

test('tone ponta-a-ponta: TTY + NO_COLOR sai cru', () => {
  const { lines } = runViewChild({ tty: true, noColor: true, body: toneBody });
  assert.deepEqual(lines, ['x']);
  assertNoAnsi(lines, 'tone TTY+NO_COLOR');
});

const treeBody = [
  `import { tree } from ${JSON.stringify(VIEW_URL)};`,
  "const nodes = [{ label: 'a', children: ['a1', 'a2'] }, { label: 'b' }];",
  'console.log(JSON.stringify(tree(nodes)));',
].join('\n');

test('tree default via useColor: conectores no TTY, indentação no pipe', () => {
  const ttyLines = runViewChild({ tty: true, body: treeBody }).lines;
  const ttyText = ttyLines.join('\n');
  assert.ok(ttyText.includes('├─ a'), `TTY sem conector de não-final: ${JSON.stringify(ttyLines)}`);
  assert.ok(ttyText.includes('└─ b'), `TTY sem conector de final: ${JSON.stringify(ttyLines)}`);

  const pipeLines = runViewChild({ body: treeBody }).lines;
  assert.deepEqual(pipeLines, ['a', '  a1', '  a2', 'b']);
  for (const glyph of ['├', '└', '│']) {
    assert.ok(!pipeLines.join('\n').includes(glyph), `pipe com glifo ${glyph}: ${JSON.stringify(pipeLines)}`);
  }
});

const progressBody = [
  `import { progress } from ${JSON.stringify(VIEW_URL)};`,
  'console.log(JSON.stringify(progress(1, 2)));',
].join('\n');

test('progress default via useColor: barra █ no TTY, só sufixo no pipe', () => {
  const ttyLines = runViewChild({ tty: true, body: progressBody }).lines;
  const ttyText = ttyLines.join('\n');
  assert.ok(ttyText.includes('█'), `TTY sem bloco da barra: ${JSON.stringify(ttyLines)}`);
  assert.ok(ttyText.includes('50% (1/2)'), `TTY sem sufixo: ${JSON.stringify(ttyLines)}`);

  assert.deepEqual(runViewChild({ body: progressBody }).lines, ['50% (1/2)']);
});

// Fixture travada na TG-05: 1 ativo com descrição (verbose) + 1 fechado
// com due e sem issues (total 0 → "sem issues"; verbose → "(sem descrição)").
const MILESTONES_FIXTURE = [
  {
    number: 21, title: 'app-layer/f1', state: 'open',
    open_issues: 1, closed_issues: 9, description: 'Objetivo: X\nEARS: PMS-010',
  },
  {
    number: 6, title: 'view-layer/f1', state: 'closed',
    open_issues: 0, closed_issues: 0, due_on: '2026-01-31T23:59:59Z', description: '',
  },
];

const EXPECTED_MILESTONE_SNAPSHOT = [
  '#             Milestone                        Progresso',
  '#21 [ATIVO]   app-layer/f1                    90% (9/10)',
  '    Objetivo: X',
  '    EARS: PMS-010',
  '#6 [fechado]  view-layer/f1 · due 2026-01-31  sem issues',
  '    (sem descrição)',
];

const milestonesBody = [
  `import { buildMilestoneLines } from ${JSON.stringify(MILESTONES_URL)};`,
  `const lines = buildMilestoneLines(${JSON.stringify(MILESTONES_FIXTURE)}, { number: 21 }, { verbose: true });`,
  'console.log(JSON.stringify(lines));',
].join('\n');

test('snapshot pipe de buildMilestoneLines (deepEqual do layout TG-05)', () => {
  const { lines } = runViewChild({ body: milestonesBody });
  assert.deepEqual(lines, EXPECTED_MILESTONE_SNAPSHOT);
  assertNoAnsi(lines, 'buildMilestoneLines pipe');
});

const LIST_FIXTURE = [
  { domain: 'github', action: 'check', subcommand: 'queue', description: 'Fila do pipeline' },
  { domain: 'agent', action: 'sync', subcommand: 'start', description: 'Cria worktree isolada' },
  { domain: 'agent', action: 'check', subcommand: 'status', description: 'Radar de colisão' },
  { domain: 'agent', action: 'check', subcommand: 'list', description: 'Lista agentes ativos' },
];

const EXPECTED_LIST_SNAPSHOT = [
  'agent',
  '  check',
  '    list — Lista agentes ativos',
  '    status — Radar de colisão',
  '  sync',
  '    start — Cria worktree isolada',
  'github',
  '  check',
  '    queue — Fila do pipeline',
];

const listBody = [
  `import { buildListLines } from ${JSON.stringify(LIST_URL)};`,
  `console.log(JSON.stringify(buildListLines(${JSON.stringify(LIST_FIXTURE)})));`,
].join('\n');

test('snapshot pipe de buildListLines (2 domínios, deepEqual)', () => {
  const { lines } = runViewChild({ body: listBody });
  assert.deepEqual(lines, EXPECTED_LIST_SNAPSHOT);
  assertNoAnsi(lines, 'buildListLines pipe');
});

test('TTY estrutural de buildMilestoneLines: ANSI dos badges + █ da barra (sem snapshot exato)', () => {
  const { lines } = runViewChild({ tty: true, body: milestonesBody });
  const text = lines.join('\n');
  // eslint-disable-next-line no-control-regex -- o teste procura o escape para provar a cor dos badges em TTY
  assert.ok(/\x1b/.test(text), `TTY sem ANSI: ${JSON.stringify(lines)}`);
  assert.ok(text.includes('█'), `TTY sem bloco da barra: ${JSON.stringify(lines)}`);
});

test('TTY estrutural de buildListLines: conectores ├─/└─ (sem snapshot exato)', () => {
  const { lines } = runViewChild({ tty: true, body: listBody });
  const text = lines.join('\n');
  assert.ok(text.includes('├─'), `TTY sem conector ├─: ${JSON.stringify(lines)}`);
  assert.ok(text.includes('└─'), `TTY sem conector └─: ${JSON.stringify(lines)}`);
});

function captureConsole(fn) {
  const original = { log: console.log, warn: console.warn, error: console.error };
  const calls = [];
  const record = (...args) => calls.push(args.map((arg) => String(arg)).join(' '));
  console.log = record;
  console.warn = record;
  console.error = record;
  try {
    fn();
  } finally {
    console.log = original.log;
    console.warn = original.warn;
    console.error = original.error;
  }
  return calls;
}

test('VIEW-003: --json (jsonMode) suprime log.info/warn/error/success', () => {
  const ctx = buildContext(['--json'], { jsonMode: true });
  const calls = captureConsole(() => {
    ctx.log.info('info-msg');
    ctx.log.warn('warn-msg');
    ctx.log.error('error-msg');
    ctx.log.success('success-msg');
  });
  assert.deepEqual(calls, []);
});

test('VIEW-003 contraste: sem --json o log emite com prefixos', () => {
  const ctx = buildContext([], {});
  const calls = captureConsole(() => {
    ctx.log.info('info-msg');
    ctx.log.warn('warn-msg');
    ctx.log.error('error-msg');
    ctx.log.success('success-msg');
  });
  assert.equal(calls.length, 4);
  const text = calls.join('\n');
  assert.ok(text.includes('[INFO ] info-msg'), `sem prefixo INFO: ${JSON.stringify(calls)}`);
  assert.ok(text.includes('[WARN ] warn-msg'), `sem prefixo WARN: ${JSON.stringify(calls)}`);
  assert.ok(text.includes('[ERROR] error-msg'), `sem prefixo ERROR: ${JSON.stringify(calls)}`);
  assert.ok(text.includes('[ OK  ] success-msg'), `sem prefixo OK: ${JSON.stringify(calls)}`);
});
