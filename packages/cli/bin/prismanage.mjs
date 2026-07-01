#!/usr/bin/env node
/**
 * prismanage — CLI de gerenciamento do projeto fimdatrilha.com.br
 *
 * Roteamento domain-first (3 níveis), via auto-discovery por filesystem:
 *   prismanage <domain> <action> <subcommand>   → _engine/runner.mjs
 *
 * O arquivo scripts/src/<domain>/<action>/<subcommand>.mjs existir É o registro.
 * Não há registro manual. Actions válidas: check, make, sync, run, list.
 *
 * Comandos meta:
 *   prismanage list [domain] [--json]            → _engine/list.mjs (alias: --list)
 *   prismanage status [--json] [--pretty]        → _engine/status.mjs
 *   prismanage check <domain> [--json] [-v]      → _engine/orchestrator.mjs (roda todos os check/ do domain)
 *   prismanage --help | --version
 *
 * Uso:
 *   node prismanage/bin/prismanage.mjs <domain> <action> <subcommand> [opções]
 *   node prismanage/bin/prismanage.mjs list [domain] [--json]
 *   node prismanage/bin/prismanage.mjs github sync start "feat: algo"
 *   node prismanage/bin/prismanage.mjs content check frontmatter
 */

import { pathToFileURL } from 'node:url';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from '../src/lib/args.mjs';
import { resolveProjectRoot } from '../src/_engine/root.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Resolve o root do projeto consumidor UMA vez e propaga via env, ANTES de
// qualquer import dinâmico do _engine (discover/list/status/orchestrator/runner
// são todos `await import`, logo rodam depois desta linha). Assim todo o núcleo
// reusa a mesma raiz memoizada em vez de recalcular ad-hoc.
process.env.PRISMANAGE_ROOT = process.env.PRISMANAGE_ROOT || resolveProjectRoot();

const CLI_NAME = 'prismanage';
const VERSION = '1.0.0';
const ENGINE_DIR = path.join(__dirname, '..', 'src', '_engine');

// Actions que identificam roteamento domain-first (devem casar com VALID_ACTIONS em _engine/discover.mjs)
const DOMAIN_FIRST_ACTIONS = new Set(['check', 'make', 'sync', 'run', 'list', 'create', 'guard']);

function logError(msg) { console.log(`\x1b[31m[ERROR]\x1b[0m ${msg}`); }

function createGlobalHelp() {
  const lines = [
    `${CLI_NAME} v${VERSION}`,
    '',
    'Roteamento domain-first (3 níveis):',
    '  prismanage <domain> <action> <subcommand> [opções]',
    '',
    'O arquivo scripts/src/<domain>/<action>/<subcommand>.mjs existir É o registro.',
    'Actions válidas: check, make, sync, run, list, guard.',
    '',
    'Descoberta de comandos:',
    '  prismanage list [domain]          Lista os plugins disponíveis (alias: --list)',
    '  prismanage list [domain] --json   Output machine-readable (onde necessario)',
    '',
    'Comandos meta:',
    '  prismanage status [--json]        Estado do git + contagem de plugins',
    '  prismanage check <domain>         Roda todos os check/ de um domain',
    '',
    'Opções globais:',
    '  --help, -h                        Mostra esta ajuda',
    '  --version, -v                     Mostra a versão',
    '  --json                            Output machine-readable (onde suportado)',
    '',
    'Exemplos:',
    '  prismanage list',
    '  prismanage list github --json',
    '  prismanage github sync start "feat: algo"',
    '  prismanage content check frontmatter',
    '  prismanage agent guard here',
    '  prismanage build run full',
    '',
  ];
  return lines.join('\n');
}

/* ─── DISPATCH ─── */

async function run(argv) {
  let [arg0, arg1, arg2, ...rest] = argv;

  // Normaliza `prismanage <domain> check [flags]` (sem subcomando) para
  // `prismanage check <domain> [flags]` — roda todos os check/ do domínio.
  if (arg1 === 'check' && arg0 !== 'check' && (arg2 === undefined || arg2.startsWith('-'))) {
    argv = ['check', arg0, ...argv.slice(2)];
    [arg0, arg1, arg2, ...rest] = argv;
  }

  // ── --version ──────────────────────────────────────────────────────────
  if (arg0 === '--version') {
    console.log(`${CLI_NAME} v${VERSION}`);
    return;
  }

  // ── --help / nenhum comando ──────────────────────────────────────────────
  if (!arg0 || arg0 === '--help' || arg0 === '-h') {
    console.log(createGlobalHelp());
    // Lista dinâmica dos domínios descobertos (best-effort).
    try {
      const { discoverAll } = await import(
        pathToFileURL(path.join(ENGINE_DIR, 'discover.mjs')).href
      );
      const counts = {};
      for (const p of await discoverAll()) counts[p.domain] = (counts[p.domain] ?? 0) + 1;
      const domStr = Object.entries(counts).sort().map(([d, n]) => `${d}(${n})`).join('  ');
      if (domStr) {
        console.log('Domínios disponíveis:');
        console.log(`  ${domStr}`);
        console.log('  → detalhe: prismanage list <domínio>\n');
      }
    } catch { /* lista dinâmica é opcional */ }
    return;
  }

  // ── Lista de plugins: `prismanage list [domain]` ou `prismanage --list [domain]` ──
  if (arg0 === 'list' || arg0 === '--list' || arg0.startsWith('--list')) {
    const { printList } = await import(
      pathToFileURL(path.join(ENGINE_DIR, 'list.mjs')).href
    );

    const flags = parseArgs(argv.slice(1));
    const domainFilter = flags.positional[0] || null;
    const actionFilter = flags.flags.action || null;
    const jsonMode     = flags.flags.json === true;
    const prettyMode   = flags.flags.pretty === true;
    const verboseMode  = flags.flags.verbose === true || flags.flags.v === true;

    await printList({ domain: domainFilter, action: actionFilter, json: jsonMode, pretty: prettyMode, verbose: verboseMode });
    return;
  }

  // ── prismanage status [--json] [--pretty] ────────────────────────────────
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
      if (result.wrangler) {
        console.log('');
        console.log(`\x1b[34mwrangler\x1b[0m  project: ${result.wrangler.project || '—'} · env ativo: ${result.wrangler.active_environment || '—'}`);
        for (const e of result.wrangler.environments || []) {
          const marker = e.active ? '→' : ' ';
          console.log(`  ${marker} ${e.name.padEnd(10)} ${e.url}`);
        }
      }
      if (result.milestone) {
        console.log('');
        console.log(`\x1b[34mmilestone\x1b[0m #${result.milestone.number} ${result.milestone.title} \x1b[90m(${result.milestone.state})\x1b[0m`);
        if (result.milestone.docPath) {
          console.log(`  \x1b[90mdoc: ${result.milestone.docPath}\x1b[0m`);
        }
      }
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

  // ── Orquestrador: prismanage check <domain> ──────────────────────────────
  //
  // Roda todos os plugins check/ do domain em sequência.
  if (arg0 === 'check' && arg1) {
    const domain = arg1;
    const { runChecksForDomain } = await import(
      pathToFileURL(path.join(ENGINE_DIR, 'orchestrator.mjs')).href
    );
    const checkFlags = parseArgs(argv.slice(2));
    const jsonMode = checkFlags.flags.json === true;
    const verbose  = checkFlags.flags.verbose === true || checkFlags.flags.v === true;
    const result = await runChecksForDomain(domain, { jsonMode, verbose });

    if (jsonMode) {
      const pretty = argv.includes('--pretty');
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
          for (const d of r.details) {
            if (d === '') {
              console.log('');
              continue;
            }
            console.log(`    \x1b[90m• ${d}\x1b[0m`);
          }
        }
        if (r.fix_hint) console.log(`    \x1b[33mDica: ${r.fix_hint}\x1b[0m`);
      }
      if (result.milestone) {
        console.log('');
        console.log(`\x1b[34mmilestone\x1b[0m #${result.milestone.number} ${result.milestone.title} \x1b[90m(${result.milestone.state})\x1b[0m`);
        if (result.milestone.docPath) {
          console.log(`  \x1b[90mdoc: ${result.milestone.docPath}\x1b[0m`);
        }
      }
    }
    process.exitCode = result.status === 'error' ? 1 : 0;
    return;
  }

  // ── Roteamento 3-níveis: prismanage <domain> <action> <subcommand> ───────
  //
  // Heurística: se argv[1] é uma action válida, trata como domain-first.
  if (arg0 && arg1 && DOMAIN_FIRST_ACTIONS.has(arg1)) {
    const domain     = arg0;
    const action     = arg1;
    const subcommand = arg2;

    if (!subcommand) {
      logError(`Falta subcomando: prismanage ${domain} ${action} <subcommand>`);
      console.log(`\nExemplo: prismanage ${domain} ${action} frontmatter\n`);
      console.log(`Use prismanage list ${domain} para ver comandos disponíveis.\n`);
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
            if (d === '') {
              console.log('');
              continue;
            }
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

  // ── Comando desconhecido ─────────────────────────────────────────────────
  logError(`Comando desconhecido: "${[arg0, arg1].filter(Boolean).join(' ')}"`);
  console.log('');
  console.log('Use "prismanage <domain> <action> <subcommand>".');
  console.log('Veja "prismanage list" para os comandos disponíveis.\n');
  console.log(createGlobalHelp());
  process.exitCode = 1;
}

run(process.argv.slice(2)).catch((err) => {
  logError(err.message);
  if (process.env.PRISMANAGE_DEBUG) {
    console.error(err.stack);
  }
  process.exitCode = 1;
});
