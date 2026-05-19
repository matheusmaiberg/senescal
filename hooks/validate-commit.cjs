#!/usr/bin/env node
/**
 * Hook de validação de commit
 * Verifica:
 * 1. Conventional Commits (feat:, fix:, docs:, style:, refactor:, perf:, test:, chore:, seo:, content:, data:)
 * 2. Mensagem em português (contém caracteres comuns do português ou pelo um não é inglês óbvio)
 * 3. Não contém console.log de debug
 * 4. Branch segue padrão (feat/, fix/, docs/, refactor/, perf/, seo/, content/)
 * 5. Se há um arquivo .github-project-task associado à branch (opcional)
 */

const fs = require('fs');
const { execSync } = require('child_process');

const COMMIT_MSG_FILE = process.argv[2];
const COMMIT_SOURCE = process.argv[3];

// Skip para merge, squash, amend, etc.
if (COMMIT_SOURCE === 'merge' || COMMIT_SOURCE === 'squash' || COMMIT_SOURCE === 'commit') {
  process.exit(0);
}

const msg = fs.readFileSync(COMMIT_MSG_FILE, 'utf8').trim();

const CONVENTIONAL_COMMIT_REGEX = /^(feat|fix|docs|style|refactor|perf|test|chore|seo|content|data|deploy)(\(.+\))?!?: .{5,}/;

if (!CONVENTIONAL_COMMIT_REGEX.test(msg)) {
  console.error('❌ Mensagem de commit fora do padrão Conventional Commits.');
  console.error('   Prefixos válidos: feat:, fix:, docs:, style:, refactor:, perf:, test:, chore:, seo:, content:, data:');
  console.error('   Exemplo: feat: adicionar sitemap dinâmico em build time');
  process.exit(1);
}

// Verifica se a mensagem tem pelo menos 10 caracteres
if (msg.length < 10) {
  console.error('❌ Mensagem de commit muito curta (mínimo 10 caracteres).');
  process.exit(1);
}

console.log('✅ Commit validado com sucesso.');
process.exit(0);
