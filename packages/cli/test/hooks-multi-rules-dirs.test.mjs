/**
 * test/hooks-multi-rules-dirs.test.mjs — Testes de múltiplos RULES_DIRS
 *
 * Cobre:
 * - rules-custom sobrescreve rules (dedup por name)
 * - rules-custom inexistente (fail-open, ignora silenciosamente)
 * - Ordem de carregamento: rules-custom → rules
 * - Comportamento real via subprocesso (runner + entry-point do template):
 *   custom vence o dedup, fail-open sem rules-custom/, coexistência
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

// Helper: cria diretório temporário com rules
function createTempRulesDir(rules) {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'hooks-test-'));
  for (const [name, content] of Object.entries(rules)) {
    fs.writeFileSync(path.join(tempDir, `${name}.mjs`), content);
  }
  return tempDir;
}

// Helper: limpa diretório temporário
function cleanupTempDir(dir) {
  try {
    fs.rmSync(dir, { recursive: true, force: true });
  } catch {
    /* diretório já removido — ignora */
  }
}

// Mock de rule simples
const mockRule = (name, priority = 100) => `
export const meta = {
  name: '${name}',
  events: ['PreToolUse'],
  priority: ${priority},
};
export function matches() { return false; }
export function execute() { return null; }
`;

test('RULES_DIRS inclui rules-custom e rules', async () => {
  // Importa o runner para verificar RULES_DIRS
  const runnerPath = path.join(
    path.dirname(fileURLToPath(import.meta.url)),
    '..',
    'templates',
    'claude',
    'hooks',
    'engine',
    'runner.mjs'
  );

  // Lê o arquivo para verificar a constante RULES_DIRS
  const content = fs.readFileSync(runnerPath, 'utf8');
  assert.ok(content.includes("path.join(HOOKS_DIR, 'rules-custom')"));
  assert.ok(content.includes("path.join(HOOKS_DIR, 'rules')"));
});

test('rules-custom inexistente não quebra (fail-open)', async () => {
  // Cria apenas rules/ (sem rules-custom/)
  const rulesDir = createTempRulesDir({
    'test-rule': mockRule('test-rule', 100),
  });

  try {
    // Tenta carregar rules de um diretório que não existe
    // O runner deve ignorar silenciosamente (fail-open)
    const nonExistentDir = path.join(rulesDir, 'non-existent');
    let files;
    try {
      files = fs.readdirSync(nonExistentDir).filter(f => f.endsWith('.mjs'));
    } catch {
      files = []; // fail-open: diretório ausente → ignora
    }

    // Deve retornar array vazio, não quebrar
    assert.ok(Array.isArray(files));
  } finally {
    cleanupTempDir(rulesDir);
  }
});

test('dedup por name: rules-custom sobrescreve rules', () => {
  // Simula o comportamento de dedup
  const seenNames = new Set();
  const rules = [];

  // Primeiro: rules-custom (prioridade alta)
  const customRule = { meta: { name: 'minha-rule', priority: 150 } };
  if (!seenNames.has(customRule.meta.name)) {
    seenNames.add(customRule.meta.name);
    rules.push(customRule);
  }

  // Segundo: rules (padrão) — mesma name, deve ser pulada
  const defaultRule = { meta: { name: 'minha-rule', priority: 100 } };
  if (!seenNames.has(defaultRule.meta.name)) {
    seenNames.add(defaultRule.meta.name);
    rules.push(defaultRule);
  }

  // Deve ter apenas 1 rule (a de rules-custom)
  assert.equal(rules.length, 1);
  assert.equal(rules[0].meta.priority, 150); // prioridade da custom
});

test('dedup permite rules com names diferentes', () => {
  const seenNames = new Set();
  const rules = [];

  // rules-custom
  const customRule = { meta: { name: 'custom-rule', priority: 150 } };
  if (!seenNames.has(customRule.meta.name)) {
    seenNames.add(customRule.meta.name);
    rules.push(customRule);
  }

  // rules (padrão) — name diferente, deve ser adicionada
  const defaultRule = { meta: { name: 'default-rule', priority: 100 } };
  if (!seenNames.has(defaultRule.meta.name)) {
    seenNames.add(defaultRule.meta.name);
    rules.push(defaultRule);
  }

  // Deve ter 2 rules (ambas)
  assert.equal(rules.length, 2);
});

// --- Casos comportamentais via subprocesso (runner real do template) ---
//
// O runner.mjs isolado não lê stdin (sem main): quem lê o payload e chama
// run() é entry-points/run.mjs. Por isso a árvore temporária copia os três
// arquivos do template e o spawn mira o entry-point — caminho real de uso.

const TEMPLATE_HOOKS_DIR = path.join(
  path.dirname(fileURLToPath(import.meta.url)),
  '..',
  'templates',
  'claude',
  'hooks'
);

// Rule mock comportamental: execute devolve marcador distinguível no output.
const behavioralRule = (name, marker, matches) => `
export const meta = {
  name: '${name}',
  events: ['PreToolUse'],
  priority: 50,
};
export function matches() { return ${matches}; }
export function execute() { return { marker: '${marker}' }; }
`;

// Monta <tmp>/hooks/ com engine + entry-point copiados do template e
// config.json mínimo (fail-open: loader cobre ausência, mas explicita o contrato).
function buildHooksTree() {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'hooks-runner-'));
  const hooksDir = path.join(tmpRoot, 'hooks');
  fs.mkdirSync(path.join(hooksDir, 'engine'), { recursive: true });
  fs.mkdirSync(path.join(hooksDir, 'entry-points'), { recursive: true });
  fs.mkdirSync(path.join(hooksDir, 'rules'), { recursive: true });
  for (const file of ['runner.mjs', 'config-loader.mjs']) {
    fs.copyFileSync(
      path.join(TEMPLATE_HOOKS_DIR, 'engine', file),
      path.join(hooksDir, 'engine', file)
    );
  }
  fs.copyFileSync(
    path.join(TEMPLATE_HOOKS_DIR, 'entry-points', 'run.mjs'),
    path.join(hooksDir, 'entry-points', 'run.mjs')
  );
  fs.writeFileSync(
    path.join(hooksDir, 'config.json'),
    JSON.stringify({ version: 1, defaults: { failOpen: true, timeout: 15000 }, rules: {} })
  );
  return { tmpRoot, hooksDir };
}

function writeRule(hooksDir, dir, file, content) {
  const targetDir = path.join(hooksDir, dir);
  fs.mkdirSync(targetDir, { recursive: true });
  fs.writeFileSync(path.join(targetDir, file), content);
}

// Roda o entry-point real como subprocesso com payload PreToolUse/Bash no stdin.
function runRunner(hooksDir, tmpRoot) {
  const payload = JSON.stringify({
    hook_event_name: 'PreToolUse',
    tool_name: 'Bash',
    tool_input: { command: 'echo hi' },
    cwd: tmpRoot,
  });
  return spawnSync(
    process.execPath,
    [path.join(hooksDir, 'entry-points', 'run.mjs')],
    { input: payload, encoding: 'utf8' }
  );
}

test('subprocesso: rules-custom sobrescreve rules (mesmo meta.name → marcador custom)', () => {
  const { tmpRoot, hooksDir } = buildHooksTree();
  try {
    writeRule(hooksDir, 'rules', 'mock.mjs', behavioralRule('mock-rule', 'canonical', true));
    writeRule(hooksDir, 'rules-custom', 'mock.mjs', behavioralRule('mock-rule', 'custom', true));

    const result = runRunner(hooksDir, tmpRoot);

    assert.equal(result.status, 0, result.stderr);
    assert.equal(JSON.parse(result.stdout).marker, 'custom');
  } finally {
    cleanupTempDir(tmpRoot);
  }
});

test('subprocesso: sem rules-custom/ a canônica roda (fail-open, exit 0)', () => {
  const { tmpRoot, hooksDir } = buildHooksTree();
  try {
    writeRule(hooksDir, 'rules', 'mock.mjs', behavioralRule('mock-rule', 'canonical', true));
    // rules-custom/ deliberadamente ausente

    const result = runRunner(hooksDir, tmpRoot);

    assert.equal(result.status, 0, result.stderr);
    assert.equal(JSON.parse(result.stdout).marker, 'canonical');
  } finally {
    cleanupTempDir(tmpRoot);
  }
});

test('subprocesso: coexistência (names diferentes, só a custom casa → custom)', () => {
  const { tmpRoot, hooksDir } = buildHooksTree();
  try {
    writeRule(hooksDir, 'rules', 'canonical.mjs', behavioralRule('canonical-only', 'canonical', false));
    writeRule(hooksDir, 'rules-custom', 'custom.mjs', behavioralRule('custom-only', 'custom', true));

    const result = runRunner(hooksDir, tmpRoot);

    assert.equal(result.status, 0, result.stderr);
    assert.equal(JSON.parse(result.stdout).marker, 'custom');
  } finally {
    cleanupTempDir(tmpRoot);
  }
});
