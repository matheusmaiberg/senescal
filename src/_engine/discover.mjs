/**
 * _engine/discover.mjs — File-system routing
 *
 * Mapeia `prismanage <domain> <action> <subcommand>` para
 * `scripts/src/<domain>/<action>/<subcommand>.mjs`.
 *
 * Nenhum registro manual. O arquivo existir é o registro.
 */

import { pathToFileURL } from 'node:url';
import fsPromises from 'node:fs/promises';
import nodePath from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = nodePath.dirname(__filename);

// Raiz de scripts/src/
const SRC_DIR = nodePath.resolve(__dirname, '..'); // scripts/src/

// Diretórios ignorados no discovery (não são domains)
const IGNORED_DIRS = new Set([
  '_engine',
  '_templates',
  'lib',
  'core',
  'commands',
  'utils',
  'factories',
  'config',
]);

// Actions válidas (o nome da pasta intermediária define o contrato)
// Deve casar com DOMAIN_FIRST_ACTIONS em bin/prismanage.mjs
const VALID_ACTIONS = new Set(['check', 'make', 'sync', 'run', 'list', 'create', 'guard']);

// ─── discoverPlugin ──────────────────────────────────────────────────────────

/**
 * Carrega o módulo de um plugin específico se o arquivo existir.
 *
 * @param {string} domain — ex: "content"
 * @param {string} action — ex: "check"
 * @param {string} subcommand — ex: "frontmatter"
 * @returns {Promise<object|null>} — default export do módulo, ou null
 */
export async function discoverPlugin(domain, action, subcommand) {
  const pluginPath = nodePath.join(SRC_DIR, domain, action, `${subcommand}.mjs`);

  try {
    await fsPromises.access(pluginPath);
  } catch {
    return null;
  }

  const mod = await import(pathToFileURL(pluginPath).href);
  return mod.default ?? null;
}

// ─── discoverAll ─────────────────────────────────────────────────────────────

/**
 * Varre scripts/src/ recursivamente (domain/action/subcommand.mjs)
 * e retorna metadados de todos os plugins encontrados.
 *
 * @returns {Promise<Array<{
 *   domain: string,
 *   action: string,
 *   subcommand: string,
 *   description: string,
 *   severity?: string,
 *   when?: string[],
 *   supports_dry_run?: boolean,
 *   pluginPath: string,
 * }>>}
 */
export async function discoverAll() {
  const results = [];

  let domainDirs;
  try {
    domainDirs = await fsPromises.readdir(SRC_DIR, { withFileTypes: true });
  } catch {
    return results;
  }

  for (const domainEntry of domainDirs) {
    if (!domainEntry.isDirectory()) continue;
    const domain = domainEntry.name;

    // Ignora diretórios reservados
    if (IGNORED_DIRS.has(domain)) continue;
    // Ignora diretórios que começam com _ ou .
    if (domain.startsWith('_') || domain.startsWith('.')) continue;

    const domainDir = nodePath.join(SRC_DIR, domain);
    let actionDirs;
    try {
      actionDirs = await fsPromises.readdir(domainDir, { withFileTypes: true });
    } catch {
      continue;
    }

    for (const actionEntry of actionDirs) {
      if (!actionEntry.isDirectory()) continue;
      const action = actionEntry.name;

      // Só aceita actions válidas
      if (!VALID_ACTIONS.has(action)) continue;

      const actionDir = nodePath.join(domainDir, action);
      let subFiles;
      try {
        subFiles = await fsPromises.readdir(actionDir, { withFileTypes: true });
      } catch {
        continue;
      }

      for (const subEntry of subFiles) {
        if (!subEntry.isFile()) continue;
        if (!subEntry.name.endsWith('.mjs')) continue;

        const subcommand = subEntry.name.slice(0, -4); // remove .mjs
        const pluginPath = nodePath.join(actionDir, subEntry.name);

        // Tenta carregar o módulo para extrair metadados
        let meta = {
          domain,
          action,
          subcommand,
          description: '',
          pluginPath,
        };

        try {
          const mod = await import(pathToFileURL(pluginPath).href);
          const plugin = mod.default;

          if (plugin && typeof plugin === 'object') {
            if (plugin.description) meta.description = plugin.description;
            if (plugin.severity) meta.severity = plugin.severity;
            if (plugin.when) meta.when = plugin.when;
            if (plugin.supports_dry_run !== undefined) {
              meta.supports_dry_run = plugin.supports_dry_run;
            } else if (action === 'sync' || action === 'run') {
              meta.supports_dry_run = true;
            }
            // depends: metadata opcional, não consumida pelo runner atualmente
          }
        } catch {
          // Plugin com erro de import — inclui com metadados mínimos
          meta.description = '(erro ao carregar plugin)';
          meta.load_error = true;
        }

        results.push(meta);
      }
    }
  }

  // Ordena por domain, action, subcommand
  results.sort((a, b) => {
    const da = `${a.domain}/${a.action}/${a.subcommand}`;
    const db = `${b.domain}/${b.action}/${b.subcommand}`;
    return da.localeCompare(db);
  });

  return results;
}
