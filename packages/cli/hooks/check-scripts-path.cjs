#!/usr/bin/env node
/**
 * check-scripts-path.js
 * Pre-commit hook: valida se scripts do package.json apontam para arquivos existentes.
 * Se package.json foi modificado, verifica todos os paths de scripts.
 */

const { execSync } = require('child_process');
const fs = require('fs');
const path = require('path');
const { defaultLogger: log } = require('./lib/logger.cjs');

const { resolveProjectRoot, resolvePaths, loadConfigTolerant } = require('./lib/root.cjs');
const ROOT = resolveProjectRoot();
const P = resolvePaths(ROOT, loadConfigTolerant(ROOT));

const REPO_ROOT = P.root;
const APP_DIR = P.app;
const PACKAGE_JSON = path.join(P.app, 'package.json');

function getStagedFiles() {
  try {
    return execSync('git diff --cached --name-only', { encoding: 'utf-8', cwd: REPO_ROOT }).trim().split('\n').filter(Boolean);
  } catch {
    return [];
  }
}

function validateScriptPaths() {
  log.info('🔧 Validando paths dos scripts...');

  if (!fs.existsSync(PACKAGE_JSON)) {
    log.error(`❌ package.json não encontrado em ${PACKAGE_JSON}`);
    process.exit(1);
  }

  const pkg = JSON.parse(fs.readFileSync(PACKAGE_JSON, 'utf-8'));
  const scripts = pkg.scripts || {};
  const errors = [];

  for (const [name, cmd] of Object.entries(scripts)) {
    // Procura por comandos que apontam para arquivos .js/.mjs/.cjs
    const matches = cmd.match(/(?:node|node\s+)(\.\.?\/[^\s\"]+\.(?:js|mjs|cjs))/g);
    if (!matches) continue;

    for (const match of matches) {
      const filePath = match.replace(/^node\s+/, '').trim();
      // Resolve relativo ao app/ (onde o package.json vive)
      const resolved = path.resolve(APP_DIR, filePath);
      if (!fs.existsSync(resolved)) {
        errors.push(`  ❌ Script "${name}": arquivo não encontrado: ${filePath} (resolve: ${path.relative(REPO_ROOT, resolved)})`);
      }
    }
  }

  if (errors.length > 0) {
    log.error('❌ Scripts com paths quebrados detectados:');
    errors.forEach(e => log.error(e));
    log.error('\n💡 Corrija os paths em app/package.json antes de commitar.');
    process.exit(1);
  }

  log.success('✅ Todos os scripts apontam para arquivos existentes');
}

// Só roda se package.json foi modificado no commit atual
const staged = getStagedFiles();
const packageJsonModified = staged.some(f => f === 'app/package.json' || f.endsWith('/package.json'));

if (packageJsonModified) {
  validateScriptPaths();
} else {
  log.debug('⏭️  package.json não modificado, pulando validação de scripts');
}
