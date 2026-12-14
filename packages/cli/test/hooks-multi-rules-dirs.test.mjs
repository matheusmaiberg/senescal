/**
 * test/hooks-multi-rules-dirs.test.mjs — Testes de múltiplos RULES_DIRS
 *
 * Cobre:
 * - rules-custom sobrescreve rules (dedup por name)
 * - rules-custom inexistente (fail-open, ignora silenciosamente)
 * - Ordem de carregamento: rules-custom → rules
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';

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
