/**
 * _engine/list.mjs — Lista todos os plugins disponíveis.
 *
 * Usado por `senescal list [domain] [--names] [--verbose]` (alias: --list).
 */

import { discoverAll } from './discover.mjs';
import { tone, tree } from '../lib/view.mjs';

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

// ─── buildListLines ───────────────────────────────────────────────────────────

/**
 * Monta as linhas da listagem (modo default) como árvore
 * domain → action → subcommand via `tree()` do kit de view (TG-06/VIEW-008).
 *
 * Builder puro, sem IO: ordena uma CÓPIA por (domain, action, subcommand) —
 * determinística independente da ordem de entrada — e devolve `string[]`.
 * `commands` vazio/não-array → `[]`.
 *
 * Rótulos: raiz = domínio com `tone.accent` (substitui o CYAN legado — azul
 * em TTY, cru em pipe); folha = subcomando + descrição inline com
 * `tone.muted('— desc')` + `[load_error]` com `tone.warn` quando aplicável
 * (mesmos trechos/tons do legado, agora via `tone`, que já resolve
 * pipe≡cru). Em `verbose`, a `load_error_message` vira nó filho da folha
 * (`tone.muted(message)`) — só com `verbose && load_error &&
 * load_error_message` (condição legada preservada).
 *
 * Em TTY, `tree()` usa conectores (├─/└─/│) em vez da indentação simples do
 * legado; em pipe, indentação de 2 espaços/nível, sem ANSI e sem glifos —
 * as mesmas linhas de dado do formato legado na nova hierarquia.
 *
 * @param {object[]} commands
 * @param {{ verbose?: boolean }} [opts]
 * @returns {string[]}
 */
export function buildListLines(commands, { verbose = false } = {}) {
  if (!Array.isArray(commands) || commands.length === 0) return [];

  const sorted = [...commands].sort((a, b) =>
    String(a?.domain ?? '').localeCompare(String(b?.domain ?? ''))
    || String(a?.action ?? '').localeCompare(String(b?.action ?? ''))
    || String(a?.subcommand ?? '').localeCompare(String(b?.subcommand ?? '')),
  );

  const roots = [];
  const domainNodes = new Map();
  const actionNodes = new Map();

  for (const cmd of sorted) {
    const domain = String(cmd?.domain ?? '');
    const action = String(cmd?.action ?? '');

    if (!domainNodes.has(domain)) {
      const node = { label: tone.accent(domain), children: [] };
      domainNodes.set(domain, node);
      roots.push(node);
    }

    const actionKey = `${domain}\0${action}`;
    if (!actionNodes.has(actionKey)) {
      const node = { label: action, children: [] };
      actionNodes.set(actionKey, node);
      domainNodes.get(domain).children.push(node);
    }

    const label = `${String(cmd?.subcommand ?? '')}`
      + (cmd?.description ? ` ${tone.muted(`— ${cmd.description}`)}` : '')
      + (cmd?.load_error ? ` ${tone.warn('[load_error]')}` : '');

    const leaf = { label };
    if (verbose && cmd?.load_error && cmd?.load_error_message) {
      leaf.children = [{ label: tone.muted(cmd.load_error_message) }];
    }
    actionNodes.get(actionKey).children.push(leaf);
  }

  return tree(roots);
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

  const tty   = process.stdout.isTTY;
  const RESET = tty ? '\x1b[0m' : '';
  const BOLD  = tty ? '\x1b[1m' : '';

  console.log(`${BOLD}Plugins (${sorted.length}):${RESET}`);

  for (const line of buildListLines(sorted, { verbose })) {
    console.log(line);
  }
}
