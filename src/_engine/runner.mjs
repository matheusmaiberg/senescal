/**
 * _engine/runner.mjs — Executa plugin com ctx.
 *
 * Captura exceções e retorna schema de resposta padronizado (seção 7 do PRD).
 * Zero process.exit() — lança exceção ou retorna erro estruturado.
 */

import { discoverPlugin } from './discover.mjs';
import { buildContext } from './context.mjs';

// ─── runPlugin ────────────────────────────────────────────────────────────────

/**
 * Descobre, monta contexto e executa um plugin.
 *
 * @param {string} domain      — ex: "content"
 * @param {string} action      — ex: "check"
 * @param {string} subcommand  — ex: "frontmatter"
 * @param {string[]} args      — argv restante (flags, etc.)
 * @param {{ jsonMode?: boolean }} [opts]
 *
 * @returns {Promise<{
 *   schema_version: 1,
 *   domain: string,
 *   action: string,
 *   subcommand: string,
 *   status: 'ok'|'warn'|'error',
 *   duration_ms: number,
 *   dry_run: boolean,
 *   results: object[],
 *   retry_command: string|null,
 *   unexpected: boolean,
 *   open_questions: string[],
 * }>}
 */
export async function runPlugin(domain, action, subcommand, args = [], opts = {}) {
  const retryCommand = `prismanage ${domain} ${action} ${subcommand}`;
  const jsonMode = opts.jsonMode ?? args.includes('--json');
  const ctx = buildContext(args, { jsonMode });
  const startMs = Date.now();

  // Descoberta do plugin
  let plugin;
  try {
    plugin = await discoverPlugin(domain, action, subcommand);
  } catch (err) {
    return makeErrorResponse({
      domain, action, subcommand, retryCommand,
      startMs, unexpected: true,
      message: `Falha ao carregar plugin: ${err.message}`,
      rawError: err.message,
    });
  }

  if (!plugin) {
    return makeErrorResponse({
      domain, action, subcommand, retryCommand,
      startMs, unexpected: false,
      message: `Plugin não encontrado: prismanage ${domain} ${action} ${subcommand}`,
      rawError: null,
    });
  }

  if (typeof plugin.run !== 'function') {
    return makeErrorResponse({
      domain, action, subcommand, retryCommand,
      startMs, unexpected: false,
      message: `Plugin inválido: falta export "run(ctx)"`,
      rawError: null,
    });
  }

  // Execução
  let pluginResult;
  try {
    pluginResult = await plugin.run(ctx);
  } catch (err) {
    return makeErrorResponse({
      domain, action, subcommand, retryCommand,
      startMs, unexpected: true,
      message: 'Erro não mapeado no plugin',
      rawError: err.message,
    });
  }

  // Normaliza resultado do plugin
  const result = normalizePluginResult(pluginResult, plugin);
  const durationMs = Date.now() - startMs;

  const status = computeStatus(result, plugin);

  return {
    schema_version: 1,
    domain,
    action,
    subcommand,
    status,
    duration_ms: durationMs,
    dry_run: ctx.args.dryRun,
    results: [result],
    retry_command: retryCommand,
    unexpected: false,
    open_questions: result.open_questions ?? [],
  };
}

// ─── helpers ─────────────────────────────────────────────────────────────────

function normalizePluginResult(raw, plugin) {
  if (!raw || typeof raw !== 'object') {
    raw = { ok: Boolean(raw) };
  }

  return {
    name:           plugin.name ?? 'unknown',
    ok:             raw.ok ?? false,
    message:        raw.message ?? null,
    fix_hint:       raw.fix_hint ?? null,
    details:        raw.details ?? [],
    open_questions: raw.open_questions ?? [],
    // campos extras passados pelo plugin são preservados
    ...Object.fromEntries(
      Object.entries(raw).filter(([k]) =>
        !['ok', 'message', 'fix_hint', 'details', 'open_questions'].includes(k)
      )
    ),
  };
}

function computeStatus(result, plugin) {
  if (result.ok) return 'ok';

  const severity = plugin.severity ?? 'error';
  return severity === 'warn' ? 'warn' : 'error';
}

function makeErrorResponse({ domain, action, subcommand, retryCommand, startMs, unexpected, message, rawError }) {
  return {
    schema_version: 1,
    domain,
    action,
    subcommand,
    status: 'error',
    duration_ms: Date.now() - startMs,
    dry_run: false,
    results: [
      {
        name:           `${domain}-${action}-${subcommand}`,
        ok:             false,
        message,
        fix_hint:       null,
        details:        [],
        open_questions: [],
        ...(rawError ? { raw_error: rawError } : {}),
      },
    ],
    retry_command: retryCommand,
    unexpected,
    open_questions: [],
  };
}
