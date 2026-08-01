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
import fsSync from 'node:fs';
import nodePath from 'node:path';
import { fileURLToPath } from 'node:url';
import { PACKAGE_ROOT } from './root.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = nodePath.dirname(__filename);

// O discovery varre os PLUGINS do PROPRIO pacote (package-scoped), NAO o root
// do consumidor. Por isso ancoramos no PACKAGE_ROOT (dir que contem bin/ e
// src/) — mesmo valor que o antigo resolve(__dirname,'..','..'), mas sem
// duplicar o calculo e deixando explicito que isto e do pacote, nao do projeto.
const SRC_DIR = nodePath.resolve(__dirname, '..'); // <packageRoot>/src/
const MANIFEST_PATH = nodePath.join(PACKAGE_ROOT, '.plugin-manifest.json');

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

// Actions válidas (o nome da pasta intermediária define o contrato).
// Fonte única: _engine/actions.mjs (compartilhada com bin e tools/check/plugins).
import { VALID_ACTIONS } from './actions.mjs';

// ─── path safety ─────────────────────────────────────────────────────────────

function assertSafePath(...parts) {
  const abs = nodePath.resolve(...parts);
  if (!abs.startsWith(SRC_DIR + nodePath.sep) && abs !== SRC_DIR) {
    throw new Error(`Caminho fora de scripts/src: ${abs}`);
  }
  return abs;
}

function isSafeName(name) {
  return typeof name === 'string'
    && name.length > 0
    && !name.includes('..')
    && !nodePath.isAbsolute(name)
    && /^[A-Za-z0-9_.-]+$/.test(name);
}

// ─── manifest helpers ─────────────────────────────────────────────────────────

async function makeCacheBusterUrlAsync(absPath) {
  const stat = await fsPromises.stat(absPath).catch(() => null);
  const mtime = stat ? Math.floor(stat.mtimeMs) : Date.now();
  return `${pathToFileURL(absPath).href}?v=${mtime}`;
}

/**
 * Tenta carregar metadados de um manifesto gerado previamente.
 * Só usa o manifesto se ele for mais recente que todos os plugins listados.
 * @returns {Promise<Array<object>|null>}
 */
async function loadManifest() {
  if (!fsSync.existsSync(MANIFEST_PATH)) return null;

  let manifest;
  try {
    const raw = await fsPromises.readFile(MANIFEST_PATH, 'utf-8');
    manifest = JSON.parse(raw);
  } catch {
    return null;
  }

  if (!manifest || !Array.isArray(manifest.plugins)) return null;

  const manifestStat = await fsPromises.stat(MANIFEST_PATH).catch(() => null);
  if (!manifestStat) return null;

  // Valida se o manifesto ainda reflete os arquivos atuais (mtime + size).
  for (const entry of manifest.plugins) {
    if (!entry.pluginPath || typeof entry.pluginPath !== 'string') return null;

    const absPath = nodePath.resolve(PACKAGE_ROOT, entry.pluginPath);
    if (!absPath.startsWith(PACKAGE_ROOT + nodePath.sep)) return null;

    try {
      const stat = await fsPromises.stat(absPath);
      if (stat.mtimeMs > manifestStat.mtimeMs) return null;
      if (entry.size !== undefined && stat.size !== entry.size) return null;
    } catch {
      return null; // plugin removido
    }
  }

  return manifest.plugins.map((entry) => ({
    ...entry,
    pluginPath: nodePath.resolve(PACKAGE_ROOT, entry.pluginPath),
  }));
}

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
  if (![domain, action, subcommand].every(isSafeName)) {
    throw new Error(`Nome de plugin inválido: ${domain}/${action}/${subcommand}`);
  }

  if (!VALID_ACTIONS.has(action)) {
    return null;
  }

  const pluginPath = assertSafePath(SRC_DIR, domain, action, `${subcommand}.mjs`);

  try {
    await fsPromises.access(pluginPath);
  } catch {
    return null;
  }

  const url = await makeCacheBusterUrlAsync(pluginPath);
  const mod = await import(url);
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
  // Usa manifesto gerado se estiver atualizado — evita importar 110+ módulos.
  const fromManifest = await loadManifest();
  if (fromManifest) {
    return fromManifest.sort((a, b) => {
      const da = `${a.domain}/${a.action}/${a.subcommand}`;
      const db = `${b.domain}/${b.action}/${b.subcommand}`;
      return da.localeCompare(db);
    });
  }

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
    if (!isSafeName(domain)) continue;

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
      if (!isSafeName(action)) continue;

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
        if (!isSafeName(subEntry.name)) continue;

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
          const url = await makeCacheBusterUrlAsync(pluginPath);
          const mod = await import(url);
          const plugin = mod.default;

          // Só registra como plugin se tem default export objeto — arquivos
          // sem default export (ex: `ide-ports.mjs`, `ide-workspace.mjs`) são
          // bibliotecas auxiliares compartilhadas, não plugins invocáveis.
          // (#337 — limpa o discover de libs que nunca deveriam ter entrado).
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
            results.push(meta);
          }
        } catch (err) {
          // Erro de import — inclui com metadados mínimos + mensagem do erro,
          // surfaceada em --verbose (antes era engolida). Pode ser plugin
          // legítimo com bug, então mantém registrado pra detecção.
          meta.description = '(erro ao carregar plugin)';
          meta.load_error = true;
          meta.load_error_message = err?.message ?? String(err);
          results.push(meta);
        }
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

/**
 * Invalida o manifesto em disco, forçando rediscovery completo na próxima execução.
 */
export async function invalidateManifest() {
  try {
    await fsPromises.unlink(MANIFEST_PATH);
  } catch {
    // ignora se não existe
  }
}
