#!/usr/bin/env node
/**
 * senescal — CLI de gerenciamento de projetos (senescal)
 *
 * Roteamento domain-first (3 níveis), via auto-discovery por filesystem:
 *   senescal <domain> <action> <subcommand>   → _engine/runner.mjs
 *
 * O arquivo src/<domain>/<action>/<subcommand>.mjs existir É o registro.
 * Não há registro manual. Actions válidas: check, make, sync, run, list.
 *
 * Comandos meta:
 *   senescal list [domain] [--names] [-v]      → _engine/list.mjs (alias: --list)
 *   senescal status [--json] [--pretty]        → _engine/status.mjs
 *   senescal check <domain> [--json] [-v]      → _engine/orchestrator.mjs (roda todos os check/ do domain)
 *   senescal --help | --version
 *
 * Uso:
 *   node senescal/bin/senescal.mjs <domain> <action> <subcommand> [opções]
 *   node senescal/bin/senescal.mjs list [domain] [--names]
 *   node senescal/bin/senescal.mjs github sync start "feat: algo"
 *   node senescal/bin/senescal.mjs content check frontmatter
 */

import { pathToFileURL } from 'node:url';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from '../src/lib/args.mjs';
import { red, green, yellow, blue, gray } from '../src/lib/colors.mjs';
import { resolveProjectRoot, PACKAGE_ROOT } from '../src/_engine/root.mjs';
import { loadEnvHierarchy, formatEnvSource } from '../src/lib/env-loader.mjs';
import { VALID_ACTIONS } from '../src/_engine/actions.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Resolve o root do projeto consumidor UMA vez e propaga via env, ANTES de
// qualquer import dinâmico do _engine (discover/list/status/orchestrator/runner
// são todos `await import`, logo rodam depois desta linha). Assim todo o núcleo
// reusa a mesma raiz memoizada em vez de recalcular ad-hoc.
process.env.SENESCAL_ROOT = process.env.SENESCAL_ROOT || resolveProjectRoot();
process.env.SENESCAL_CLI_ROOT = process.env.SENESCAL_CLI_ROOT || PACKAGE_ROOT;

// Carrega .env global do senescal e .env do projeto, respeitando a hierarquia:
// process.env > .env global do senescal > .env do projeto.
const { sources: _envSources } = loadEnvHierarchy();
if (process.env.SENESCAL_DEBUG) {
  const iaKeys = ['ANTHROPIC_API_KEY', 'ZAI_API_KEY', 'KIMI_API_KEY', 'OPENAI_API_KEY'];
  for (const key of iaKeys) {
    if (_envSources[key]) {
      console.error(
        `[senescal] ${key}: ${formatEnvSource(_envSources[key])}`,
      );
    }
  }
}

const CLI_NAME = 'senescal';
// Versão lida do package.json (fonte única — o release bump atualiza lá).
const VERSION = (() => {
  try {
    const pkg = JSON.parse(
      readFileSync(path.join(__dirname, '..', 'package.json'), 'utf-8'),
    );
    return pkg.version ?? '0.0.0';
  } catch {
    return '0.0.0';
  }
})();
const ENGINE_DIR = path.join(__dirname, '..', 'src', '_engine');

// Actions que identificam roteamento domain-first — fonte única em _engine/actions.mjs
const DOMAIN_FIRST_ACTIONS = VALID_ACTIONS;

function logError(msg) { console.log(`${red('[ERROR]')} ${msg}`); }

const statusIconFor = (status) =>
  status === 'ok' ? green('✓') : status === 'warn' ? yellow('⚠') : red('✗');

/**
 * Ajuda de um plugin específico: `senescal <domain> <action> <sub> --help`.
 * Imprime metadados (description, usage, dry-run) SEM executar o run().
 */
async function printPluginHelp(domain, action, subcommand) {
  const { discoverPlugin } = await import(
    pathToFileURL(path.join(ENGINE_DIR, 'discover.mjs')).href
  );
  const plugin = await discoverPlugin(domain, action, subcommand);
  if (!plugin) {
    logError(`Plugin não encontrado: ${domain} ${action} ${subcommand}`);
    process.exitCode = 1;
    return;
  }
  console.log(`${blue(`${domain} ${action} ${subcommand}`)} — ${plugin.description ?? ''}`);
  const usage = Array.isArray(plugin.usage) ? plugin.usage : plugin.usage ? [plugin.usage] : [];
  if (usage.length) {
    console.log('\nUso:');
    for (const u of usage) console.log(`  ${u}`);
  }
  const extras = [];
  if (plugin.supports_dry_run) extras.push('--dry-run');
  extras.push('--json', '--verbose');
  console.log(`\nFlags globais: ${extras.join(', ')}`);
}

/**
 * Lista os subcommands de um domain/action (usado quando o subcommand falta).
 */
async function printSubcommandList(domain, action) {
  const { discoverAll } = await import(
    pathToFileURL(path.join(ENGINE_DIR, 'discover.mjs')).href
  );
  const plugins = (await discoverAll()).filter((p) => p.domain === domain && p.action === action);
  if (!plugins.length) {
    console.log(`(nenhum subcommand em ${domain} ${action})`);
    return;
  }
  console.log(`Subcommands de ${blue(`${domain} ${action}`)}:`);
  for (const p of plugins) {
    console.log(`  ${p.subcommand.padEnd(22)} ${gray(p.description ?? '')}`);
  }
}

function createGlobalHelp() {
  const lines = [
    `${CLI_NAME} v${VERSION}`,
    '',
    'Roteamento domain-first (3 níveis):',
    '  senescal <domain> <action> <subcommand> [opções]',
    '',
    'O arquivo scripts/src/<domain>/<action>/<subcommand>.mjs existir É o registro.',
    'Actions válidas: check, make, sync, run, list, guard.',
    '',
    'Descoberta de comandos:',
    '  senescal list [domain]          Lista os plugins disponíveis (alias: --list)',
    '  senescal list --names           Só domain/action/subcommand, um por linha',
    '',
    'Comandos meta:',
    '  senescal status [--json]        Estado do git + contagem de plugins',
    '  senescal check <domain>         Roda todos os check/ de um domain',
    '',
    'Opções globais:',
    '  --help, -h                        Mostra esta ajuda',
    '  --version, -v                     Mostra a versão',
    '  --json                            Output machine-readable (onde suportado)',
    '',
    'Exemplos:',
    '  senescal list',
    '  senescal list --names',
    '  senescal list github',
    '  senescal github sync start "feat: algo"',
    '  senescal content check frontmatter',
    '  senescal agent guard here',
    '  senescal build run full',
    '',
  ];
  return lines.join('\n');
}

/* ─── DISPATCH ─── */

async function run(argv) {
  let [arg0, arg1, arg2, ...rest] = argv;

  // Normaliza `senescal <domain> check [flags]` (sem subcomando) para
  // `senescal check <domain> [flags]` — roda todos os check/ do domínio.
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
        console.log('  → detalhe: senescal list <domínio>\n');
      }
    } catch { /* lista dinâmica é opcional */ }
    return;
  }

  // ── Lista de plugins: `senescal list [domain]` ou `senescal --list [domain]` ──
  if (arg0 === 'list' || arg0 === '--list' || arg0.startsWith('--list')) {
    const { printList } = await import(
      pathToFileURL(path.join(ENGINE_DIR, 'list.mjs')).href
    );

    const flags = parseArgs(argv.slice(1));
    const domainFilter = flags.positional[0] || null;
    const actionFilter = flags.flags.action || null;
    const namesMode    = flags.flags.names === true;
    const verboseMode  = flags.flags.verbose === true || flags.flags.v === true;

    await printList({ domain: domainFilter, action: actionFilter, names: namesMode, verbose: verboseMode });
    return;
  }

  // ── senescal status [--json] [--pretty] ────────────────────────────────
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
      const clean = g.clean ? green('clean') : yellow(`${g.staged}staged ${g.modified}mod ${g.untracked}untracked`);
      console.log(`${blue('branch')}  ${g.branch}  ${g.ahead ? `↑${g.ahead}` : ''}${g.behind ? `↓${g.behind}` : ''}`);
      console.log(`${blue('git')}     ${clean}`);
      console.log(`${blue('commit')}  ${g.last_commit}`);
      if (result.wrangler) {
        console.log('');
        console.log(`${blue('wrangler')}  project: ${result.wrangler.project || '—'} · env ativo: ${result.wrangler.active_environment || '—'}`);
        for (const e of result.wrangler.environments || []) {
          const marker = e.active ? '→' : ' ';
          console.log(`  ${marker} ${e.name.padEnd(10)} ${e.url}`);
        }
      }
      if (result.milestone) {
        console.log('');
        console.log(`${blue('milestone')} #${result.milestone.number} ${result.milestone.title} ${gray(`(${result.milestone.state})`)}`);
        if (result.milestone.docPath) {
          console.log(`  ${gray(`doc: ${result.milestone.docPath}`)}`);
        }
      }
      console.log('');
      for (const [domain, counts] of Object.entries(result.plugins)) {
        const parts = Object.entries(counts).filter(([,n]) => n > 0).map(([a,n]) => `${a}:${n}`).join(' ');
        console.log(`  ${gray(domain.padEnd(12))} ${parts}`);
      }
      if (result.next_action) {
        console.log(`\n${yellow('→')} ${result.next_action}`);
      }
    }
    return;
  }

  // ── Orquestrador: senescal check <domain> ──────────────────────────────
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
      console.log(`${statusIconFor(result.status)} ${result.message} ${gray(`(${result.duration_ms}ms)`)}`);
      for (const r of result.results) {
        console.log(`  ${statusIconFor(r.status)} ${r.message}`);
        if (r.details && r.details.length && verbose) {
          for (const d of r.details) {
            if (d === '') {
              console.log('');
              continue;
            }
            console.log(`    ${gray(`• ${d}`)}`);
          }
        }
        if (r.fix_hint) console.log(`    ${yellow(`Dica: ${r.fix_hint}`)}`);
        if (r.next_command) console.log(`    ${green('→ próximo:')} ${r.next_command}`);
      }
      if (result.milestone) {
        console.log('');
        console.log(`${blue('milestone')} #${result.milestone.number} ${result.milestone.title} ${gray(`(${result.milestone.state})`)}`);
        if (result.milestone.docPath) {
          console.log(`  ${gray(`doc: ${result.milestone.docPath}`)}`);
        }
      }
    }
    process.exitCode = result.status === 'error' ? 1 : 0;
    return;
  }

  // ── Roteamento 3-níveis: senescal <domain> <action> <subcommand> ───────
  //
  // Heurística: se argv[1] é uma action válida, trata como domain-first.
  if (arg0 && arg1 && DOMAIN_FIRST_ACTIONS.has(arg1)) {
    const domain     = arg0;
    const action     = arg1;
    const subcommand = arg2;

    // `senescal github sync` ou `senescal github sync --help`:
    // lista os subcommands disponíveis em vez de só reclamar.
    if (!subcommand || subcommand.startsWith('-')) {
      await printSubcommandList(domain, action);
      process.exitCode = subcommand && !['--help', '-h'].includes(subcommand) ? 1 : 0;
      return;
    }

    // `senescal <domain> <action> <sub> --help`: ajuda do plugin, sem executar.
    if (rest.includes('--help') || rest.includes('-h')) {
      await printPluginHelp(domain, action, subcommand);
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
      const statusIcon = statusIconFor(result.status);

      for (const r of result.results) {
        const msg = r.message || (r.ok ? 'Ok' : 'Falhou');
        console.log(`${statusIcon} ${msg} ${gray(`(${result.duration_ms}ms)`)}`);

        if (r.details && r.details.length > 0) {
          for (const d of r.details) {
            if (d === '') {
              console.log('');
              continue;
            }
            console.log(`  ${gray(`• ${d}`)}`);
          }
        }

        if (r.fix_hint) {
          console.log(`  ${yellow(`Dica: ${r.fix_hint}`)}`);
        }

        if (r.next_command) {
          console.log(`  ${green('→ próximo:')} ${r.next_command}`);
        }
      }

      if (result.open_questions && result.open_questions.length > 0) {
        console.log(`\n${yellow('[ATENÇÃO] Questões em aberto:')}`);
        for (const q of result.open_questions) {
          console.log(`  ? ${q}`);
        }
      }

      if (result.unexpected) {
        console.log(`\n${red('[ATENÇÃO] Erro inesperado capturado pelo engine.')}`);
        // Surfaceia a causa raiz (raw_error) — antes ficava só em --json. Num
        // 503 do GitHub, isto mostra o "HTTP 503"/"invalid character '<'" em vez
        // do opaco "Erro não mapeado no plugin" (issue #144).
        const raw = result.results[0]?.raw_error;
        if (raw) {
          const lines = String(raw).split('\n').map((l) => l.trim()).filter(Boolean).slice(0, 4);
          for (const l of lines) console.log(`  ${gray(l)}`);
        }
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
  console.log('Use "senescal <domain> <action> <subcommand>".');
  console.log('Veja "senescal list" para os comandos disponíveis.\n');
  console.log(createGlobalHelp());
  process.exitCode = 1;
}

run(process.argv.slice(2)).catch((err) => {
  logError(err.message);
  if (process.env.SENESCAL_DEBUG) {
    console.error(err.stack);
  }
  process.exitCode = 1;
});
