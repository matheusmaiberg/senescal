#!/usr/bin/env node
/**
 * Pre-commit hook cross-platform
 */

const { execSync } = require('child_process');
const fs = require('fs');
const path = require('path');
const { defaultLogger: log } = require('./lib/logger.cjs');

const APP_DIR = path.resolve(__dirname, '../../app');
const PROTECTED_BRANCHES = ['master', 'main', 'deploy'];

// Pastas que não precisam disparar build (conteúdo puro, sem impacto no app)
const BUILD_SKIP_PREFIXES = ['docs/', '.claude/'];

function isBuildSkip() {
  try {
    const staged = execSync('git diff --cached --name-only --diff-filter=ACMRD', { encoding: 'utf-8' })
      .trim().split('\n').filter(Boolean);
    return staged.length > 0 && staged.every(f => BUILD_SKIP_PREFIXES.some(p => f.startsWith(p)));
  } catch {
    return false;
  }
}

function run(cmd, cwd = APP_DIR) {
  log.info(`> ${cmd}`);
  try {
    execSync(cmd, { cwd, stdio: 'inherit' });
  } catch (err) {
    process.exit(1);
  }
}

// 🚨 BLOQUEIO REDUNDANTE: nunca commitar direto na master/main/deploy
function checkBranchProtection() {
  try {
    const branch = execSync('git branch --show-current', { encoding: 'utf-8' }).trim();
    if (PROTECTED_BRANCHES.includes(branch)) {
      log.error('');
      log.error('═══════════════════════════════════════════════════════════════');
      log.error('  COMMIT BLOQUEADO — Branch \'' + branch + '\' é protegida.');
      log.error('═══════════════════════════════════════════════════════════════');
      log.error('');
      log.error('Commits direto na master/main/deploy são PROIBIDOS.');
      log.error('Todo código deve passar por branch → PR → review → merge.');
      log.error('');
      log.error('Para hotfix de emergência: git commit --no-verify');
      log.error('');
      process.exit(1);
    }
  } catch {
    // Se não conseguir detectar branch, não bloqueia por aqui
    // (check-project-link.js fará a verificação)
  }
}

checkBranchProtection();

// 📝 BLOQUEIO: .md só pode existir em docs/ (exceto AGENTS.md e README.md na raiz)
function checkMarkdownLocation() {
  const repoRoot = path.resolve(__dirname, '../..');
  const docsDir = path.join(repoRoot, 'docs');
  const allowedRootFiles = ['AGENTS.md', 'CLAUDE.md', 'README.md', 'CHANGELOG.md', 'CODE_OF_CONDUCT.md', 'CONTRIBUTING.md', 'SECURITY.md'];

  let staged;
  try {
    staged = execSync('git diff --cached --name-only --diff-filter=ACMR', { encoding: 'utf-8' }).trim().split('\n').filter(Boolean);
  } catch {
    return;
  }

  for (const file of staged) {
    if (!file.endsWith('.md')) continue;
    const basename = path.basename(file);

    // Exceções permitidas na raiz
    if (allowedRootFiles.includes(basename)) continue;

    // Arquivos dentro de .github/ são permitidos (templates do GitHub)
    if (file.startsWith('.github/')) continue;

    // Arquivos de configuração do Claude Code são permitidos
    if (file.startsWith('.claude/')) continue;

    // Verifica se está dentro de docs/
    const fullPath = path.join(repoRoot, file);
    const relativeToDocs = path.relative(docsDir, fullPath);
    if (relativeToDocs.startsWith('..') || path.isAbsolute(relativeToDocs)) {
      log.error('');
      log.error('═══════════════════════════════════════════════════════════════');
      log.error('  COMMIT BLOQUEADO — Arquivo .md fora de docs/');
      log.error('═══════════════════════════════════════════════════════════════');
      log.error('');
      log.error(`Arquivo: ${file}`);
      log.error('');
      log.error('Regra: Todo arquivo .md deve ficar em docs/');
      log.error('Exceções permitidas na raiz: AGENTS.md, README.md');
      log.error('');
      process.exit(1);
    }
  }
}

checkMarkdownLocation();

// Valida convenções de documentos (severity: warn — educa, não bloqueia)
log.info('📋 Verificando convenções de documentos...');
try {
  const manageScript = path.resolve(__dirname, '../bin/prismanage.mjs');
  execSync(`node "${manageScript}" docs check conventions`, { stdio: 'inherit' });
} catch {
  // severity: warn — não bloqueia o commit, apenas educa
}

// Verifica vínculo com GitHub Project
log.info('🔗 Verificando vínculo com GitHub Project...');
try {
  execSync('node "' + __dirname + '/check-project-link.cjs"', { stdio: 'inherit' });
} catch (err) {
  process.exit(1);
}

// Verifica paths dos scripts npm (se package.json foi modificado)
log.info('🔧 Verificando paths dos scripts...');
try {
  execSync('node "' + __dirname + '/check-scripts-path.cjs"', { stdio: 'inherit' });
} catch (err) {
  process.exit(1);
}

// Verifica console.log de debug
log.info('🔍 Verificando console.log de debug...');
const srcDir = path.join(APP_DIR, 'src');
function checkConsoleLog(dir) {
  for (const f of fs.readdirSync(dir)) {
    const p = path.join(dir, f);
    if (fs.statSync(p).isDirectory()) {
      checkConsoleLog(p);
    } else if (p.endsWith('.ts') || p.endsWith('.tsx')) {
      // Logger/debug utilitários são permitidos usar console.log
      const basename = path.basename(p);
      if (basename === 'logger.ts' || basename === 'logger.tsx' || basename === 'debug.ts') {
        continue;
      }
      const content = fs.readFileSync(p, 'utf8');
      const lines = content.split('\n');
      for (let i = 0; i < lines.length; i++) {
        const line = lines[i];
        if (line.includes('console.log') && !line.includes('// eslint-disable') && !line.includes('logger')) {
          log.error(`console.log encontrado em ${p}:${i + 1}`);
          log.error(`   ${line.trim()}`);
          process.exit(1);
        }
      }
    }
  }
}

checkConsoleLog(srcDir);

// Formata arquivos staged com Prettier
log.info('🎨 Formatando arquivos staged com Prettier...');
try {
  execSync('npx lint-staged', { cwd: APP_DIR, stdio: 'inherit' });
} catch (err) {
  log.error('Prettier encontrou erros de formatação.');
  process.exit(1);
}

// TODO: Reativar lint quando os 75 erros preexistentes forem corrigidos
// run('pnpm lint');

// Roda build para garantir que nao quebra (skip para pastas de conteúdo puro)
if (isBuildSkip()) {
  log.info('⚡ Somente docs/public/.claude alterados — build pulado');
} else {
  run('pnpm build');
}

log.success('Pre-commit passou');
