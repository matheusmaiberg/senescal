/**
 * _engine/list.mjs — Lista todos os plugins disponíveis.
 *
 * Usado por `prismanage list [domain] [--names] [--verbose]` (alias: --list).
 */

import { discoverAll } from './discover.mjs';

// ─── listPlugins ──────────────────────────────────────────────────────────────

/**
 * Retorna metadados de todos os plugins descobertos, com filtragem opcional.
 *
 * @param {{ domain?: string, action?: string }} [filters]
 * @returns {Promise<{
 *   schema_version: 1,
 *   commands: object[],
 * }>}
 */
export async function listPlugins({ domain, action } = {}) {
  let plugins = await discoverAll();

  if (domain) {
    plugins = plugins.filter((p) => p.domain === domain);
  }

  if (action) {
    plugins = plugins.filter((p) => p.action === action);
  }

  const commands = plugins.map(({ pluginPath, load_error, ...meta }) => ({
    ...meta,
    // Garante que campos esperados estejam presentes
    description:      meta.description ?? '',
    severity:         meta.severity ?? null,
    when:             meta.when ?? [],
    supports_dry_run: meta.supports_dry_run ?? (meta.action === 'sync' || meta.action === 'run'),
    ...(load_error ? { load_error: true } : {}),
  }));

  return {
    schema_version: 1,
    commands,
  };
}

// ─── printList ────────────────────────────────────────────────────────────────

/**
 * Imprime a lista de plugins no stdout, em formato token-eficiente para
 * consumo por IA (sem JSON — use `listPlugins()` diretamente se precisar de
 * dados estruturados em código).
 *
 * Dois modos:
 * - `names: true`  → só `domain/action/subcommand`, um por linha (roteador).
 * - default        → compacto, agrupado por domínio, com descrição inline.
 *
 * Cores ANSI só quando stdout é um TTY — em pipe (o caso comum para IA),
 * a saída sai limpa, sem códigos de escape.
 *
 * @param {{ domain?: string, action?: string, names?: boolean, verbose?: boolean }} [opts]
 */
export async function printList({ domain, action, names = false, verbose = false } = {}) {
  const result = await listPlugins({ domain, action });
  const { commands } = result;

  if (commands.length === 0) {
    const filter = [domain, action].filter(Boolean).join(' / ');
    console.log(`Nenhum plugin encontrado${filter ? ` para: ${filter}` : ''}.`);
    return;
  }

  // Ordenação determinística (domain, action, subcommand) — cache-friendly.
  const sorted = [...commands].sort((a, b) =>
    a.domain.localeCompare(b.domain)
    || a.action.localeCompare(b.action)
    || a.subcommand.localeCompare(b.subcommand),
  );

  // Modo roteador: só os endereços, sem ruído — um por linha.
  if (names) {
    for (const cmd of sorted) {
      console.log(`${cmd.domain}/${cmd.action}/${cmd.subcommand}`);
    }
    return;
  }

  const tty    = process.stdout.isTTY;
  const RESET  = tty ? '\x1b[0m'  : '';
  const BOLD   = tty ? '\x1b[1m'  : '';
  const CYAN   = tty ? '\x1b[36m' : '';
  const YELLOW = tty ? '\x1b[33m' : '';
  const GRAY   = tty ? '\x1b[90m' : '';

  console.log(`${BOLD}Plugins (${sorted.length}):${RESET}`);

  let currentDomain = null;
  for (const cmd of sorted) {
    if (cmd.domain !== currentDomain) {
      currentDomain = cmd.domain;
      console.log(`${CYAN}${currentDomain}/${RESET}`);
    }
    const desc   = cmd.description ? ` ${GRAY}— ${cmd.description}${RESET}` : '';
    const errTag = cmd.load_error ? ` ${YELLOW}[load_error]${RESET}` : '';
    console.log(`  ${cmd.action}/${cmd.subcommand}${desc}${errTag}`);
    // Em verbose, mostra a causa do erro de carregamento (antes engolida).
    if (verbose && cmd.load_error && cmd.load_error_message) {
      console.log(`    ${GRAY}${cmd.load_error_message}${RESET}`);
    }
  }
}
