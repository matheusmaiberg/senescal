/**
 * test/gates-runner.test.mjs — runGate executa gates via shell do SO sem mangling
 *
 * Regressão: no Windows o spawn manual de `cmd.exe /d /s /c <command>` (sem
 * windowsVerbatimArguments + wrap de aspas externas) corrompia comandos com
 * aspas duplas ANINHADAS — `node -e "…\"…\"…"` falhava com "Unterminated string
 * constant" (falso-negativo). Falha: gates-cmdexe-quebra-node-e-aspas (#212).
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { runGate } from '../src/github/check/gates.mjs';

// Comando na forma EXATA que falhava: node -e com aspas duplas aninhadas no -e.
const NESTED_QUOTE_CMD =
  `node -e "const o = { k: \\"v\\" }; if (o.k !== \\"v\\") process.exit(1); process.stdout.write(\\"OK\\")"`;

test('runGate: node -e com aspas duplas aninhadas passa (regressão cmd.exe Windows)', () => {
  const r = runGate(NESTED_QUOTE_CMD, process.cwd());
  assert.equal(r.ok, true, `esperava ok=true; status=${r.status} out=${r.out}`);
  assert.equal(r.status, 0);
  assert.match(r.out, /OK/);
});

test('runGate: comando composto com && (precisa de shell) funciona', () => {
  const r = runGate(
    `node -e "process.stdout.write(String(1+1))" && node -e "process.stdout.write(\\"-done\\")"`,
    process.cwd(),
  );
  assert.equal(r.ok, true, `status=${r.status} out=${r.out}`);
  assert.match(r.out, /2-done/);
});

test('runGate: gate que sai != 0 reporta ok=false (propagação de falha preservada)', () => {
  const r = runGate('node -e "process.exit(3)"', process.cwd());
  assert.equal(r.ok, false);
  assert.equal(r.status, 3);
});
