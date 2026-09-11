#!/usr/bin/env node
/**
 * Pre-commit hook cross-platform
 */

const { execSync } = require('child_process');
const fs = require('fs');
const path = require('path');
const { defaultLogger: log } = require('./lib/logger.cjs');

const { resolveProjectRoot, resolvePaths, loadConfigTolerant } = require('./lib/root.cjs');
const ROOT = resolveProjectRoot();
const P = resolvePaths(ROOT, loadConfigTolerant(ROOT));

const APP_DIR = P.app;
const PROTECTED_BRANCHES = ['master', 'main', 'deploy'];

// Layout-agnóstico: usa <app>/ quando existe (layout app/+prismanage/),
// senão a raiz do projeto (layout src/ na raiz).
const RUN_DIR = fs.existsSync(APP_DIR) ? APP_DIR : ROOT;

function run(cmd, cwd = RUN_DIR) {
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

// ── Proteção de worktree-owner ────────────────────────────────────────────────
// Se .agent-owner existir (criado por `prismanage agent sync start`), verifica se
// esta sessão possui o nonce em ~/.prismanage/sessions/<nonce>.
// Sessão dona → mostra banner informativo e continua.
// Sessão alheia → BLOQUEIA o commit (saída 1).
(function enforceWorktreeOwner() {
  const ownerFile = path.join(process.cwd(), '.agent-owner');
  if (!fs.existsSync(ownerFile)) return;

  let owner;
  try {
    owner = JSON.parse(fs.readFileSync(ownerFile, 'utf-8'));
  } catch { return; /* arquivo corrompido — deixa passar */ }

  const { name, task, nonce, createdAt } = owner;

  // Worktrees criadas antes do sistema de nonces não têm o campo `nonce`.
  // Nesses casos, apenas exibe o aviso informativo (não bloqueia).
  if (!nonce) {
    log.warn('');
    log.warn(`⚠ Esta worktree pertence ao agente "${name}"${task ? ` (${task})` : ''}.`);
    log.warn('  Confirme que você é a sessão correta (sem nonce — proteção parcial).');
    log.warn('');
    return;
  }

  // Verifica se esta sessão possui o nonce em ~/.prismanage/sessions/<nonce>
  const { homedir } = require('os');
  const sessionFile = path.join(homedir(), '.prismanage', 'sessions', nonce);
  const isOwner = fs.existsSync(sessionFile);

  if (isOwner) {
    // Sessão correta — banner informativo, não bloqueia.
    log.warn('');
    log.warn(`▸ Worktree do agente "${name}"${task ? ` — ${task}` : ''}`);
    log.warn('');
    return;
  }

  // Sessão errada — BLOQUEIA.
  log.error('');
  log.error('╔══════════════════════════════════════════════════════════════════╗');
  log.error('║  COMMIT BLOQUEADO — WORKTREE DE OUTRA SESSÃO                     ║');
  log.error('╠══════════════════════════════════════════════════════════════════╣');
  log.error(`║  Agente  : ${String(name).padEnd(52)} ║`);
  if (task)      log.error(`║  Tarefa  : ${String(task).slice(0, 52).padEnd(52)} ║`);
  if (createdAt) log.error(`║  Criado  : ${new Date(createdAt).toLocaleString('pt-BR').padEnd(52)} ║`);
  log.error('╠══════════════════════════════════════════════════════════════════╣');
  log.error('║  Esta worktree foi criada por outra sessão do Claude Code.       ║');
  log.error('║  Criar a sua própria:                                            ║');
  log.error('║    prismanage agent sync start <nome> --task "sua tarefa"        ║');
  log.error('╚══════════════════════════════════════════════════════════════════╝');
  log.error('');
  process.exit(1);
})();

// 📝 BLOQUEIO: .md só pode existir em docs/ (exceto AGENTS.md e README.md na raiz)
function checkMarkdownLocation() {
  const repoRoot = P.root;
  const docsDir = P.docs;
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

    // Estado de orquestração do prismanage (ex.: .prismanage/falhas.md, gravado
    // por `tools make flaw`) não é documentação — fica fora de docs/ por design.
    if (file.startsWith('.prismanage/')) continue;

    // Templates versionados (ex.: specs do prismanage) são permitidos
    if (file.includes('/templates/') && file.endsWith('.md')) continue;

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

// ─────────────────────────────────────────────────────────────────────────────
// Runner desacoplado: cada verificação é um step independente que COLETA
// falhas em vez de matar o commit na primeira. O desenvolvedor/agente vê
// TODOS os problemas de uma vez (uma rodada de correção, não N retries).
// Build (caro) só roda se os steps baratos passaram E há código staged.
// ─────────────────────────────────────────────────────────────────────────────

function stagedFiles() {
  try {
    return execSync('git diff --cached --name-only --diff-filter=ACMR', { encoding: 'utf-8' })
      .trim().split('\n').filter(Boolean);
  } catch {
    return [];
  }
}

const STAGED = stagedFiles();
const failures = [];

function step(name, fn) {
  log.info(name);
  try {
    const errors = fn() || [];
    if (errors.length) failures.push({ name, errors });
  } catch (err) {
    failures.push({ name, errors: [err.message.split('\n')[0]] });
  }
}

// 📋 Convenções de documentos
// Severity diferenciada: error bloqueia, warn apenas educa.
step('📋 Convenções de documentos...', () => {
  const manageScript = path.join(P.scripts, 'bin', 'prismanage.mjs');
  let output = '';
  let parsed = null;
  try {
    output = execSync(`node "${manageScript}" docs check conventions --json`, {
      encoding: 'utf-8',
      stdio: ['pipe', 'pipe', 'pipe'],
    });
  } catch (err) {
    // Mesmo em falha, tentamos parsear o JSON do stdout.
    output = err.stdout?.toString?.() ?? '';
  }

  try {
    parsed = JSON.parse(output);
  } catch {
    return ['não foi possível parsear o resultado de docs check conventions'];
  }

  const status = parsed?.status;
  if (status === 'error') {
    const items = parsed.results?.filter((r) => !r.ok && r.severity === 'error') ?? [];
    return items.map((r) => r.message ?? 'violação de convenção');
  }

  if (status === 'warn') {
    const items = parsed.results?.filter((r) => !r.ok && r.severity === 'warn') ?? [];
    for (const item of items) {
      log.warn(`  ⚠ ${item.message ?? 'aviso de convenção'}`);
    }
  }

  return [];
});

// 🔗 Vínculo com GitHub (issue da branch, PR aberto ou Project)
step('🔗 Vínculo com GitHub...', () => {
  try {
    execSync('node "' + __dirname + '/check-project-link.cjs"', { stdio: 'inherit' });
    return [];
  } catch {
    return ['trabalho não rastreado no GitHub (detalhes acima)'];
  }
});

// 🔧 Paths dos scripts npm
step('🔧 Paths dos scripts...', () => {
  try {
    execSync('node "' + __dirname + '/check-scripts-path.cjs"', { stdio: 'inherit' });
    return [];
  } catch {
    return ['paths de scripts inválidos (detalhes acima)'];
  }
});

// 🔍 console.log de debug — SÓ nos arquivos STAGED (débito pré-existente é
// caso p/ lint/CI, não p/ bloquear commits alheios). Reporta TODAS as ocorrências.
step('🔍 console.log de debug (staged)...', () => {
  const errors = [];
  const tsFiles = STAGED
    .filter(f => f.endsWith('.ts') || f.endsWith('.tsx'))
    .filter(f => !['logger.ts', 'logger.tsx', 'debug.ts'].includes(path.basename(f)))
    // Código vendorizado/congelado como referência não é código vivo do app
    .filter(f => !f.includes('api-reference/') && !f.includes('/vendor/'))
    .map(f => ({ rel: f, abs: path.join(ROOT, f) }))
    .filter(f => fs.existsSync(f.abs));
  for (const f of tsFiles) {
    const lines = fs.readFileSync(f.abs, 'utf8').split('\n');
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      if (line.includes('console.log') && !line.includes('// eslint-disable') && !line.includes('logger')) {
        errors.push(`${f.rel}:${i + 1} — ${line.trim()}`);
      }
    }
  }
  return errors;
});

// 🚧 Marcadores de conflito de merge NÃO-resolvidos — bloqueia na origem (commit
// local), antes de chegar a PR. Script separado (check-conflict-markers.mjs) com
// função pura exportada p/ teste. Regressão 2026-07: PRs #102→#107 carregaram
// sync/pr.mjs com 12 marcadores commitados que nenhum gate pegou.
step('🚧 Marcadores de conflito...', () => {
  try {
    execSync('node "' + __dirname + '/check-conflict-markers.mjs"', { stdio: 'inherit' });
    return [];
  } catch {
    return ['marcadores de conflito não-resolvidos (detalhes acima)'];
  }
});

// 🎨 Prettier via lint-staged (só se o projeto configura)
step('🎨 Formatação (lint-staged)...', () => {
  const appPkgPath = fs.existsSync(path.join(APP_DIR, 'package.json'))
    ? path.join(APP_DIR, 'package.json')
    : path.join(ROOT, 'package.json');
  const appPkg = fs.existsSync(appPkgPath) ? JSON.parse(fs.readFileSync(appPkgPath, 'utf8')) : {};
  const lintStagedDir = path.dirname(appPkgPath);
  const configured = appPkg['lint-staged']
    || fs.existsSync(path.join(lintStagedDir, '.lintstagedrc'))
    || fs.existsSync(path.join(lintStagedDir, '.lintstagedrc.json'));
  if (!configured) {
    log.info('   lint-staged não configurado — pulado');
    return [];
  }
  try {
    execSync('npx lint-staged', { cwd: lintStagedDir, stdio: 'inherit' });
    return [];
  } catch {
    return ['Prettier encontrou erros de formatação (detalhes acima)'];
  }
});

// 🔒 Secrets — nunca exibe valores, so indica arquivo/linha/tipo
step('🔒 Secrets (envs e tokens)...', () => {
  try {
    execSync('node "' + __dirname + '/check-secrets.cjs"', { stdio: 'inherit' });
    return [];
  } catch {
    return ['possivel vazamento de secrets (detalhes acima)'];
  }
});

// ── Relatório único ──────────────────────────────────────────────────────────
if (failures.length > 0) {
  log.error('');
  log.error('═══════════════════════════════════════════════════════════════');
  log.error(`  COMMIT BLOQUEADO — ${failures.length} verificação(ões) falharam:`);
  log.error('═══════════════════════════════════════════════════════════════');
  for (const f of failures) {
    log.error(`  ✗ ${f.name.replace(/\.\.\.$/, '')}`);
    for (const e of f.errors) log.error(`      • ${e}`);
  }
  log.error('');
  log.error('Corrija tudo de uma vez e commite novamente.');
  process.exit(1);
}

// 🏗️ Build (caro, por último, só quando o commit toca CÓDIGO do app).
// Gate invertido: em vez de listar o que NÃO precisa de build, listamos o
// que precisa — determinístico p/ qualquer layout.
const CODE_PREFIXES = ['src/', 'app/', 'prisma/', 'worker/', 'functions/', 'pages/', 'components/', 'lib/'];
const CODE_FILES = ['package.json', 'pnpm-lock.yaml', 'package-lock.json', 'next.config.js', 'next.config.mjs', 'tsconfig.json', 'tailwind.config.ts', 'wrangler.toml', 'wrangler.jsonc'];
const touchesCode = STAGED.some(f => CODE_PREFIXES.some(p => f.startsWith(p)) || CODE_FILES.includes(f));

if (!touchesCode) {
  log.info('⚡ Nenhum arquivo de código staged — build pulado');
} else {
  run('pnpm build');
}

log.success('Pre-commit passou');
