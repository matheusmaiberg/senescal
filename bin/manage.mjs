#!/usr/bin/env node
/**
 * manage — CLI de gerenciamento do projeto vemprailhadomel.com.br
 *
 * Roteamento em 3 níveis (novo, domain-first):
 *   manage <domain> <action> <subcommand>  → _engine/runner.mjs
 *   manage --list [domain] [--json]        → _engine/list.mjs
 *
 * Roteamento em 2 níveis (legado, preservado):
 *   manage <comando> [sub]                 → src/commands/ (engine original)
 *
 * Heurística de dispatch: se argv[1] é 'check', 'make', 'sync' ou 'run',
 * trata como roteamento 3-níveis (domain-first).
 *
 * Arquitetura: Ports & Adapters + Factory Pattern
 * - Cada comando em src/commands/ é um adapter independente.
 * - A engine faz auto-discovery e roteamento.
 * - Suporta tanto ESM quanto CJS adapters via createRequire.
 *
 * Uso:
 *   node scripts/bin/manage.mjs [comando] [opcoes]
 *   node scripts/bin/manage.mjs --help
 *   node scripts/bin/manage.mjs build full
 *   node scripts/bin/manage.mjs github start "feat: algo"
 *   node scripts/bin/manage.mjs content check frontmatter
 *   node scripts/bin/manage.mjs --list
 *   node scripts/bin/manage.mjs --list content --json
 */

import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const require = createRequire(import.meta.url);

const CLI_NAME = 'manage';
const VERSION = '1.0.0';
const COMMANDS_DIR = path.join(__dirname, '..', 'src', 'commands');
const ENGINE_DIR   = path.join(__dirname, '..', 'src', '_engine');

// Actions que identificam roteamento 3-níveis
const DOMAIN_FIRST_ACTIONS = new Set(['check', 'make', 'sync', 'run', 'list']);

/* ─── LOGGER (legado) ─── */

function logInfo(msg)    { console.log(`\x1b[34m[INFO ]\x1b[0m ${msg}`); }
function logError(msg)   { console.log(`\x1b[31m[ERROR]\x1b[0m ${msg}`); }
function logSuccess(msg) { console.log(`\x1b[32m[ OK  ]\x1b[0m ${msg}`); }
function logDebug(msg)   { if (process.env.MANAGE_DEBUG) console.log(`\x1b[90m[DEBUG]\x1b[0m ${msg}`); }

/* ─── ENGINE LEGADO (2-níveis) ─── */

const commands = new Map();
const aliases  = new Map();

function validateCommand(cmd) {
  if (!cmd.name || typeof cmd.execute !== 'function') {
    throw new Error('Command must have "name" and "execute"');
  }
}

function register(cmd) {
  validateCommand(cmd);
  if (commands.has(cmd.name)) {
    throw new Error(`Comando "${cmd.name}" já está registrado`);
  }
  commands.set(cmd.name, cmd);
  for (const alias of cmd.aliases || []) {
    aliases.set(alias, cmd.name);
  }
  logDebug(`Registrado: ${cmd.name}${cmd.aliases?.length ? ` [${cmd.aliases.join(', ')}]` : ''}`);
}

async function discover() {
  if (!fs.existsSync(COMMANDS_DIR)) {
    logError(`Diretório de comandos não encontrado: ${COMMANDS_DIR}`);
    return;
  }

  const files = fs.readdirSync(COMMANDS_DIR)
    .filter((f) => f.endsWith('.js') || f.endsWith('.cjs') || f.endsWith('.mjs'))
    .sort();

  for (const file of files) {
    const fullPath = path.join(COMMANDS_DIR, file);
    let loaded = false;

    // Tenta CJS primeiro (mais comum e rápido)
    try {
      const mod = require(fullPath);
      const cmd = mod.default || mod;
      if (cmd && typeof cmd === 'object' && cmd.name) {
        register(cmd);
        loaded = true;
      }
    } catch (err) {
      // Se for ESM, ERR_REQUIRE_ESM será lançado
      if (err.code !== 'ERR_REQUIRE_ESM') {
        logError(`Falha ao carregar comando ${file}: ${err.message}`);
        loaded = true; // Evita tentar import() após erro real
      }
    }

    if (!loaded) {
      try {
        const mod = await import(pathToFileURL(fullPath).href);
        const cmd = mod.default || mod;
        if (cmd && typeof cmd === 'object' && cmd.name) {
          register(cmd);
        }
      } catch (err) {
        logError(`Falha ao carregar comando ${file}: ${err.message}`);
      }
    }
  }

  logDebug(`${commands.size} comando(s) carregado(s)`);
}

function resolveCmd(name) {
  const realName = aliases.get(name) || name;
  return commands.get(realName);
}

function parseArgs(argv) {
  const positional = [];
  const flags = {};

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];

    if (arg === '--help' || arg === '-h') {
      flags.help = true;
    } else if (arg === '--version' || arg === '-v') {
      flags.version = true;
    } else if (arg.startsWith('--')) {
      const eq = arg.indexOf('=');
      if (eq !== -1) {
        flags[arg.slice(2, eq)] = arg.slice(eq + 1);
      } else if (i + 1 < argv.length && !argv[i + 1].startsWith('-')) {
        flags[arg.slice(2)] = argv[++i];
      } else {
        flags[arg.slice(2)] = true;
      }
    } else if (arg.startsWith('-') && arg.length === 2) {
      flags[arg.slice(1)] = true;
    } else {
      positional.push(arg);
    }
  }

  return { positional, flags, raw: argv };
}

function createGlobalHelp() {
  const lines = [
    `${CLI_NAME} v${VERSION}`,
    '',
    'Uso: manage <comando> [subcomando] [opções]',
    '',
    'Comandos (2-níveis, legado):',
  ];

  for (const cmd of commands.values()) {
    const name = `${cmd.name}${cmd.aliases?.length ? ` (${cmd.aliases.join(', ')})` : ''}`;
    lines.push(`  ${name.padEnd(20)} ${cmd.description || ''}`);
  }

  lines.push('');
  lines.push('Roteamento 3-níveis (novo, domain-first):');
  lines.push('  manage <domain> <action> <subcommand>');
  lines.push('  manage --list [domain] [--json]');
  lines.push('');
  lines.push('Opções globais:');
  lines.push('  --help, -h     Mostra ajuda');
  lines.push('  --version, -v  Mostra versão');
  lines.push('  --list         Lista todos os plugins disponíveis');
  lines.push('  --json         Output machine-readable');
  lines.push('');
  lines.push('Exemplos:');
  lines.push('  manage build full');
  lines.push('  manage github start "feat: algo"');
  lines.push('  manage content check frontmatter');
  lines.push('  manage --list');
  lines.push('  manage --list content --json');
  lines.push('');

  return lines.join('\n');
}

function createCommandHelp(cmd) {
  const lines = [
    `Comando: ${cmd.name}`,
    `Descrição: ${cmd.description || '(sem descrição)'}`,
    '',
    `Uso: manage ${cmd.name} ${cmd.usage || ''}`,
  ];

  if (cmd.options && Object.keys(cmd.options).length > 0) {
    lines.push('');
    lines.push('Opções:');
    for (const [key, desc] of Object.entries(cmd.options)) {
      lines.push(`  ${key.padEnd(20)} ${desc}`);
    }
  }

  lines.push('');
  return lines.join('\n');
}

/* ─── DISPATCH ─── */

async function run(argv) {
  const [arg0, arg1, arg2, ...rest] = argv;

  // ── --version / --help globais ──────────────────────────────────────────
  if (arg0 === '--version' || arg0 === '-v') {
    console.log(`${CLI_NAME} v${VERSION}`);
    return;
  }

  if (arg0 === '--help' || arg0 === '-h') {
    await discover();
    console.log(createGlobalHelp());
    return;
  }

  // ── --list [domain] [--json] ────────────────────────────────────────────
  if (arg0 === '--list' || (arg0 && arg0.startsWith('--list'))) {
    const { printList } = await import(
      pathToFileURL(path.join(ENGINE_DIR, 'list.mjs')).href
    );

    const flags = parseArgs(argv.slice(1));
    const domainFilter = flags.positional[0] || null;
    const actionFilter = flags.flags.action || null;
    const jsonMode     = flags.flags.json === true;
    const prettyMode   = flags.flags.pretty === true;

    await printList({ domain: domainFilter, action: actionFilter, json: jsonMode, pretty: prettyMode });
    return;
  }

  // ── manage status [--json] [--pretty] ───────────────────────────────────
  if (arg0 === 'status') {
    const { getStatus } = await import(
      pathToFileURL(path.join(ENGINE_DIR, 'status.mjs')).href
    );
    const flags    = parseArgs(argv.slice(1));
    const jsonMode = flags.flags.json === true;
    const pretty   = flags.flags.pretty === true;
    const result   = await getStatus();

    if (jsonMode) {
      console.log(JSON.stringify(result, null, pretty ? 2 : undefined));
    } else {
      const g = result.git;
      const clean = g.clean ? '\x1b[32mclean\x1b[0m' : `\x1b[33m${g.staged}staged ${g.modified}mod ${g.untracked}untracked\x1b[0m`;
      console.log(`\x1b[34mbranch\x1b[0m  ${g.branch}  ${g.ahead ? `↑${g.ahead}` : ''}${g.behind ? `↓${g.behind}` : ''}`);
      console.log(`\x1b[34mgit\x1b[0m     ${clean}`);
      console.log(`\x1b[34mcommit\x1b[0m  ${g.last_commit}`);
      console.log('');
      for (const [domain, counts] of Object.entries(result.plugins)) {
        const parts = Object.entries(counts).filter(([,n]) => n > 0).map(([a,n]) => `${a}:${n}`).join(' ');
        console.log(`  \x1b[90m${domain.padEnd(12)}\x1b[0m ${parts}`);
      }
      if (result.next_action) {
        console.log(`\n\x1b[33m→\x1b[0m ${result.next_action}`);
      }
    }
    return;
  }

  // ── Orquestrador: manage check <domain> ─────────────────────────────────
  //
  // Roda todos os plugins check/ do domain em sequência.
  if (arg0 === 'check' && arg1) {
    const domain = arg1;
    const { runChecksForDomain } = await import(
      pathToFileURL(path.join(ENGINE_DIR, 'orchestrator.mjs')).href
    );
    const jsonMode = rest.includes('--json');
    const verbose  = rest.includes('--verbose') || rest.includes('-v');
    const result = await runChecksForDomain(domain, { jsonMode, verbose });

    if (jsonMode) {
      const pretty = rest.includes('--pretty');
      console.log(JSON.stringify(result, null, pretty ? 2 : undefined));
    } else {
      const statusIcon = result.status === 'ok' ? '\x1b[32m✓\x1b[0m'
                       : result.status === 'warn' ? '\x1b[33m⚠\x1b[0m'
                       : '\x1b[31m✗\x1b[0m';
      console.log(`${statusIcon} ${result.message} \x1b[90m(${result.duration_ms}ms)\x1b[0m`);
      for (const r of result.results) {
        const icon = r.status === 'ok' ? '\x1b[32m✓\x1b[0m'
                   : r.status === 'warn' ? '\x1b[33m⚠\x1b[0m'
                   : '\x1b[31m✗\x1b[0m';
        console.log(`  ${icon} ${r.message}`);
        if (r.details && r.details.length && verbose) {
          for (const d of r.details) console.log(`    \x1b[90m• ${d}\x1b[0m`);
        }
        if (r.fix_hint) console.log(`    \x1b[33mDica: ${r.fix_hint}\x1b[0m`);
      }
    }
    process.exitCode = result.status === 'error' ? 1 : 0;
    return;
  }

  // ── Roteamento 3-níveis: manage <domain> <action> <subcommand> ──────────
  //
  // Heurística: se argv[1] é uma action válida, trata como domain-first.
  if (arg0 && arg1 && DOMAIN_FIRST_ACTIONS.has(arg1)) {
    const domain     = arg0;
    const action     = arg1;
    const subcommand = arg2;

    if (!subcommand) {
      logError(`Falta subcomando: manage ${domain} ${action} <subcommand>`);
      console.log(`\nExemplo: manage ${domain} ${action} frontmatter\n`);
      console.log(`Use manage --list ${domain} para ver comandos disponíveis.\n`);
      process.exitCode = 1;
      return;
    }

    const { runPlugin } = await import(
      pathToFileURL(path.join(ENGINE_DIR, 'runner.mjs')).href
    );

    const pluginArgs = rest; // flags e args após domain/action/subcommand
    const jsonMode   = pluginArgs.includes('--json');

    const result = await runPlugin(domain, action, subcommand, pluginArgs, { jsonMode });

    if (jsonMode) {
      const pretty = pluginArgs.includes('--pretty');
      console.log(JSON.stringify(result, null, pretty ? 2 : undefined));
    } else {
      // Output human-readable resumido
      const statusIcon = result.status === 'ok' ? '\x1b[32m✓\x1b[0m'
                       : result.status === 'warn' ? '\x1b[33m⚠\x1b[0m'
                       : '\x1b[31m✗\x1b[0m';

      for (const r of result.results) {
        const msg = r.message || (r.ok ? 'Ok' : 'Falhou');
        console.log(`${statusIcon} ${msg} \x1b[90m(${result.duration_ms}ms)\x1b[0m`);

        if (r.details && r.details.length > 0) {
          for (const d of r.details) {
            console.log(`  \x1b[90m• ${d}\x1b[0m`);
          }
        }

        if (r.fix_hint) {
          console.log(`  \x1b[33mDica: ${r.fix_hint}\x1b[0m`);
        }
      }

      if (result.open_questions && result.open_questions.length > 0) {
        console.log('\n\x1b[33m[ATENÇÃO] Questões em aberto:\x1b[0m');
        for (const q of result.open_questions) {
          console.log(`  ? ${q}`);
        }
      }

      if (result.unexpected) {
        console.log('\n\x1b[31m[ATENÇÃO] Erro inesperado capturado pelo engine.\x1b[0m');
        console.log('Reporte ao mantenedor antes de tomar ação corretiva.');
      }
    }

    if (result.status === 'error') {
      process.exitCode = 1;
    }

    return;
  }

  // ── Roteamento 2-níveis (legado): manage <command> [sub] ────────────────
  await discover();

  const commandName   = arg0;
  const commandArgv   = argv.slice(1);

  if (!commandName) {
    console.log(createGlobalHelp());
    return;
  }

  const args = parseArgs(commandArgv);

  const cmd = resolveCmd(commandName);

  if (!cmd) {
    logError(`Comando desconhecido: "${commandName}"`);
    console.log(createGlobalHelp());
    process.exitCode = 1;
    return;
  }

  if (args.flags.help) {
    console.log(createCommandHelp(cmd));
    return;
  }

  try {
    const result = cmd.execute(args);
    if (result && typeof result.then === 'function') {
      await result;
    }
  } catch (err) {
    logError(err.message);
    if (process.env.MANAGE_DEBUG) {
      console.error(err.stack);
    }
    process.exitCode = 1;
  }
}

run(process.argv.slice(2));
