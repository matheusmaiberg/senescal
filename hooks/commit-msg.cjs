#!/usr/bin/env node
/**
 * Commit-msg hook cross-platform
 * Valida Conventional Commits
 */

const fs = require('fs');

const COMMIT_MSG_FILE = process.argv[2];
const COMMIT_SOURCE = process.argv[3];

// Skip para merge, squash, amend
if (COMMIT_SOURCE === 'merge' || COMMIT_SOURCE === 'squash' || COMMIT_SOURCE === 'commit') {
  process.exit(0);
}

const msg = fs.readFileSync(COMMIT_MSG_FILE, 'utf8').trim();

// Pula commits automáticos
if (msg.startsWith('Merge') || msg.startsWith('Revert')) {
  process.exit(0);
}

const CONVENTIONAL_COMMIT_REGEX = /^(feat|fix|docs|style|refactor|perf|test|chore|seo|content|data|deploy)(\(.+\))?!?: .{5,}/;

if (!CONVENTIONAL_COMMIT_REGEX.test(msg)) {
  console.error('');
  console.error('❌ Mensagem de commit fora do padrão Conventional Commits.');
  console.error('');
  console.error('Prefixos válidos:');
  console.error('  feat:     nova funcionalidade');
  console.error('  fix:      correção de bug');
  console.error('  docs:     documentação');
  console.error('  style:    formatação/estilo');
  console.error('  refactor: refatoração');
  console.error('  perf:     performance');
  console.error('  test:     testes');
  console.error('  chore:    tarefas de build/CI');
  console.error('  seo:      otimizações de SEO');
  console.error('  content:  conteúdo/textos');
  console.error('  data:     dados/imagens/JSON');
  console.error('');
  console.error('Exemplos:');
  console.error('  feat: adicionar sitemap dinâmico em build time');
  console.error('  fix: corrigir mapeamento de imagens dos vilarejos');
  console.error('  docs: atualizar direcao.md com tasks concluidas');
  console.error('');
  process.exit(1);
}

if (msg.length < 10) {
  console.error('❌ Mensagem de commit muito curta (mínimo 10 caracteres).');
  process.exit(1);
}

console.log('✅ Commit validado com sucesso.');
process.exit(0);
