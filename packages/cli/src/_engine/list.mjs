/**
 * _engine/list.mjs — Lista todos os plugins disponíveis.
 *
 * Usado por `prismanage --list [domain] [--json]`.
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
 * Imprime a lista de plugins no stdout.
 * Usa JSON se --json, formato tabular legível caso contrário.
 *
 * @param {{ domain?: string, action?: string, json?: boolean }} [opts]
 */
export async function printList({ domain, action, json = false, pretty = false, verbose = false } = {}) {
  const result = await listPlugins({ domain, action });

  if (json) {
    console.log(JSON.stringify(result, null, pretty ? 2 : undefined));
    return;
  }

  const { commands } = result;

  if (commands.length === 0) {
    const filter = [domain, action].filter(Boolean).join(' / ');
    console.log(`Nenhum plugin encontrado${filter ? ` para: ${filter}` : ''}.`);
    return;
  }

  const RESET  = '\x1b[0m';
  const BOLD   = '\x1b[1m';
  const CYAN   = '\x1b[36m';
  const YELLOW = '\x1b[33m';
  const GRAY   = '\x1b[90m';

  console.log(`\n${BOLD}Plugins disponíveis (${commands.length}):${RESET}\n`);

  for (const cmd of commands) {
    const cmdStr = `prismanage ${cmd.domain} ${cmd.action} ${cmd.subcommand}`;
    const sevTag = cmd.severity ? ` [${cmd.severity}]` : '';
    const errTag = cmd.load_error ? ` ${YELLOW}⚠ load_error${RESET}` : '';
    console.log(`  ${CYAN}${cmdStr}${RESET}${YELLOW}${sevTag}${RESET}${errTag}`);
    if (cmd.description) {
      console.log(`  ${GRAY}${cmd.description}${RESET}`);
    }
    // Em verbose, mostra a causa do erro de carregamento (antes engolida).
    if (verbose && cmd.load_error && cmd.load_error_message) {
      console.log(`  ${YELLOW}↳ ${cmd.load_error_message}${RESET}`);
    }
  }

  console.log('');
}
