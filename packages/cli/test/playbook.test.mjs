/**
 * test/playbook.test.mjs — funções puras da lib de playbook (node --test)
 *
 * Estas funções são o "julgamento" determinístico do pipeline — cada bug aqui
 * vira decisão errada de orquestração. O caso "Bloqueia:" é regressão real
 * (pego em dry-run ao vivo antes destes testes existirem).
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  parseDependsOn,
  parseGatesBlock,
  validatePlaybook,
  parseEarsIds,
  expandEarsRanges,
  topoSort,
} from '../src/github/lib/playbook.mjs';

// ─── parseDependsOn ──────────────────────────────────────────────────────────

test('parseDependsOn: linha simples', () => {
  assert.deepEqual(parseDependsOn('> Depende de: #15'), [15]);
});

test('parseDependsOn: múltiplas refs na mesma linha', () => {
  assert.deepEqual(parseDependsOn('Depende de: #15, #17'), [15, 17]);
});

test('parseDependsOn: NÃO captura "Bloqueia:" na mesma linha (regressão)', () => {
  assert.deepEqual(parseDependsOn('> Depende de: #17 · Bloqueia: #19'), [17]);
});

test('parseDependsOn: travessão = sem dependência', () => {
  assert.deepEqual(parseDependsOn('> Depende de: — (primeira da fase) · Bloqueia: #16'), []);
});

test('parseDependsOn: corpo sem a linha', () => {
  assert.deepEqual(parseDependsOn('## Objetivo\nnada aqui'), []);
});

test('parseDependsOn: seção "## Depende de" com #N em linha separada', () => {
  assert.deepEqual(parseDependsOn('## Depende de\n\n#623'), [623]);
});

test('parseDependsOn: seção "## Dependência" com travessão = sem deps', () => {
  assert.deepEqual(parseDependsOn('## Dependência\n\n—\n\n## Objetivo\nx'), []);
});

test('parseDependsOn: seção para no próximo heading (não vaza #N de outra seção)', () => {
  assert.deepEqual(parseDependsOn('## Depende de\n\n#12\n\n## Especificação\nvia #99'), [12]);
});

// ─── parseGatesBlock ─────────────────────────────────────────────────────────

test('parseGatesBlock: extrai comandos, ignora vazias e comentários', () => {
  const body = 'x\n```gates\npnpm exec tsc --noEmit\n\n# comentário\npnpm exec vitest run src/lib\n```\ny';
  assert.deepEqual(parseGatesBlock(body), ['pnpm exec tsc --noEmit', 'pnpm exec vitest run src/lib']);
});

test('parseGatesBlock: sem bloco → []', () => {
  assert.deepEqual(parseGatesBlock('```bash\necho oi\n```'), []);
});

// ─── validatePlaybook ────────────────────────────────────────────────────────

const FULL_PLAYBOOK = [
  '> **Playbook de implementação** — executor: sonnet',
  '## Objetivo', 'x',
  '## Estado atual (já parseado)', 'x',
  '## Especificação — DDL', 'x',
  '## Arquivos', 'x',
  '## Critérios de aceite', 'x',
  '## Perguntas bloqueantes', 'x',
  '```gates', 'pnpm exec tsc --noEmit', '```',
].join('\n');

test('validatePlaybook: playbook completo passa', () => {
  const r = validatePlaybook(FULL_PLAYBOOK);
  assert.equal(r.ok, true);
  assert.deepEqual(r.missing, []);
});

test('validatePlaybook: acusa seção e gates faltantes', () => {
  const r = validatePlaybook('## Objetivo\nx');
  assert.equal(r.ok, false);
  assert.ok(r.missing.includes('Especificação'));
  assert.ok(r.missing.includes('bloco ```gates'));
});

// ─── parseEarsIds / expandEarsRanges ─────────────────────────────────────────

test('parseEarsIds: extrai IDs únicos ordenados', () => {
  assert.deepEqual(parseEarsIds('PMS-021 e PMS-010 e PMS-021 de novo'), ['PMS-010', 'PMS-021']);
});

test('expandEarsRanges: range curto PMS-010..014', () => {
  assert.deepEqual(expandEarsRanges('EARS: PMS-010..014'), ['PMS-010', 'PMS-011', 'PMS-012', 'PMS-013', 'PMS-014']);
});

test('expandEarsRanges: range com prefixo repetido PMS-033..PMS-034 + lista', () => {
  assert.deepEqual(expandEarsRanges('EARS: PMS-033..PMS-034 · PMS-003'), ['PMS-003', 'PMS-033', 'PMS-034']);
});

// ─── topoSort ────────────────────────────────────────────────────────────────

test('topoSort: cadeia linear respeitando dependências', () => {
  const { order, cycle } = topoSort([
    { number: 19, dependsOn: [18] },
    { number: 15, dependsOn: [] },
    { number: 17, dependsOn: [16] },
    { number: 16, dependsOn: [15] },
    { number: 18, dependsOn: [17] },
  ]);
  assert.deepEqual(order, [15, 16, 17, 18, 19]);
  assert.deepEqual(cycle, []);
});

test('topoSort: dependência fora do conjunto = satisfeita (issue fechada)', () => {
  const { order } = topoSort([{ number: 20, dependsOn: [5] }]);
  assert.deepEqual(order, [20]);
});

test('topoSort: empate desempata por menor número', () => {
  const { order } = topoSort([
    { number: 3, dependsOn: [] },
    { number: 1, dependsOn: [] },
    { number: 2, dependsOn: [] },
  ]);
  assert.deepEqual(order, [1, 2, 3]);
});

test('topoSort: ciclo detectado', () => {
  const { cycle } = topoSort([
    { number: 1, dependsOn: [2] },
    { number: 2, dependsOn: [1] },
  ]);
  assert.deepEqual(cycle, [1, 2]);
});
