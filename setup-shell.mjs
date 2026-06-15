#!/usr/bin/env node
/**
 * scripts/setup-shell.mjs
 *
 * Configura o alias `prismanage` no shell do desenvolvedor (bash e/ou PowerShell).
 * Roda uma vez por máquina nova. Idempotente — não duplica se já configurado.
 *
 * Uso:
 *   node scripts/setup-shell.mjs          # detecta automaticamente
 *   node scripts/setup-shell.mjs --bash   # só bash
 *   node scripts/setup-shell.mjs --pwsh   # só powershell
 *   node scripts/setup-shell.mjs --both   # ambos
 *   node scripts/setup-shell.mjs --dry-run
 */

import fs from 'node:fs';
import os from 'node:os';
import nodePath from 'node:path';
import { execSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __dirname = nodePath.dirname(fileURLToPath(import.meta.url));
const PROJECT_ROOT = nodePath.resolve(__dirname, '..');

// ─── flags ────────────────────────────────────────────────────────────────────

const argv = process.argv.slice(2);
const DRY_RUN  = argv.includes('--dry-run');
const ONLY_BASH = argv.includes('--bash');
const ONLY_PWSH = argv.includes('--pwsh');
const BOTH      = argv.includes('--both');

// sem flag → detecta o que faz sentido para a plataforma
const isWindows = process.platform === 'win32';
const doBash = BOTH || ONLY_BASH || (!ONLY_PWSH && true);       // sempre tenta bash (Git Bash no Windows também)
const doPwsh = BOTH || ONLY_PWSH || (!ONLY_BASH && isWindows);  // PowerShell só no Windows por default

// ─── helpers ──────────────────────────────────────────────────────────────────

const GREEN  = s => `\x1b[32m${s}\x1b[0m`;
const YELLOW = s => `\x1b[33m${s}\x1b[0m`;
const GRAY   = s => `\x1b[90m${s}\x1b[0m`;
const BOLD   = s => `\x1b[1m${s}\x1b[0m`;

function log(msg)     { console.log(msg); }
function ok(msg)      { console.log(GREEN(`  ✓ ${msg}`)); }
function warn(msg)    { console.log(YELLOW(`  ⚠ ${msg}`)); }
function info(msg)    { console.log(GRAY(`  · ${msg}`)); }
function section(msg) { console.log(`\n${BOLD(msg)}`); }

function writeIdempotent(filePath, marker, block) {
  const dir = nodePath.dirname(filePath);
  if (!fs.existsSync(dir)) {
    if (!DRY_RUN) fs.mkdirSync(dir, { recursive: true });
  }

  let existing = '';
  try { existing = fs.readFileSync(filePath, 'utf8'); } catch { /* novo arquivo */ }

  if (existing.includes(marker)) {
    info(`Já configurado em ${filePath}`);
    return false;
  }

  const content = `${existing.endsWith('\n') || existing === '' ? '' : '\n'}${block}\n`;

  if (DRY_RUN) {
    info(`[dry-run] Adicionaria em ${filePath}:`);
    for (const line of block.split('\n')) info(`  ${line}`);
    return false;
  }

  fs.appendFileSync(filePath, content, 'utf8');
  return true;
}

// ─── bash ─────────────────────────────────────────────────────────────────────

function setupBash() {
  section('Bash / Zsh');

  // Normaliza caminho para forward slashes (Git Bash no Windows precisa disso)
  const scriptPath = PROJECT_ROOT.replace(/\\/g, '/');

  const MARKER = '# prismanage-cli vemprailhadomel';
  const BLOCK = `\n${MARKER}
# Alias: prismanage → node scripts/bin/prismanage.mjs (sempre encontra a raiz do git)
alias prismanage='node "$(git rev-parse --show-toplevel 2>/dev/null || echo "${scriptPath}")/scripts/bin/prismanage.mjs"'`;

  const candidates = [
    nodePath.join(os.homedir(), '.bashrc'),
    nodePath.join(os.homedir(), '.bash_profile'),
  ];

  // Zsh
  const zshrc = nodePath.join(os.homedir(), '.zshrc');
  if (fs.existsSync(zshrc)) candidates.unshift(zshrc);

  const target = candidates[0];
  const added = writeIdempotent(target, MARKER, BLOCK);

  if (added) {
    ok(`Alias adicionado em ${target}`);
    info(`Recarregue com: source ${target}`);
    info(`Ou abra um novo terminal`);
  }

  // Instrução para sessão atual
  if (!DRY_RUN) {
    log('');
    log(GRAY('  Para ativar na sessão atual:'));
    log(GRAY(`    alias prismanage='node "${scriptPath}/scripts/bin/prismanage.mjs"'`));
  }
}

// ─── powershell ───────────────────────────────────────────────────────────────

function setupPowerShell() {
  section('PowerShell');

  // Detectar $PROFILE do PowerShell
  let profilePath = null;
  try {
    profilePath = execSync('powershell -NoProfile -Command "$PROFILE"', {
      encoding: 'utf-8', timeout: 5000, stdio: ['pipe', 'pipe', 'pipe']
    }).trim();
  } catch {
    warn('Não foi possível detectar $PROFILE do PowerShell — tente rodar em PowerShell');
    return;
  }

  const scriptPath = PROJECT_ROOT.replace(/\\/g, '\\');

  const MARKER = '# prismanage-cli vemprailhadomel';
  const BLOCK = `\n${MARKER}
# Funcao: prismanage -> node scripts/bin/prismanage.mjs (sempre encontra a raiz do git)
function prismanage {
  $root = & git rev-parse --show-toplevel 2>$null
  if (-not $root) { $root = "${scriptPath}" }
  & node "$root/scripts/bin/prismanage.mjs" @args
}`;

  const added = writeIdempotent(profilePath, MARKER, BLOCK);

  if (added) {
    ok(`Função adicionada em ${profilePath}`);
    info(`Recarregue com: . $PROFILE`);
    info(`Ou abra um novo terminal PowerShell`);
  }

  // Instrução para sessão atual
  if (!DRY_RUN) {
    log('');
    log(GRAY('  Para ativar na sessão atual (PowerShell):'));
    log(GRAY(`    function prismanage { & node "${scriptPath.replace(/\\/g, '/')}/scripts/bin/prismanage.mjs" @args }`));
  }
}

// ─── main ─────────────────────────────────────────────────────────────────────

log('');
log(BOLD('Setup: alias `prismanage` no shell'));
if (DRY_RUN) log(YELLOW('  [modo dry-run — nenhum arquivo sera modificado]'));
log('');
log(GRAY(`  Projeto: ${PROJECT_ROOT}`));

if (doBash) setupBash();
if (doPwsh) setupPowerShell();

log('');
log(BOLD('Pronto! Teste com:'));
log(GRAY('  prismanage --list'));
log(GRAY('  prismanage docs check prd-convention --json'));
log('');
