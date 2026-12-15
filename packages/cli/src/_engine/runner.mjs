/**
 * _engine/runner.mjs — Executa plugin com ctx.
 *
 * Captura exceções e retorna schema de resposta padronizado (seção 7 do PRD).
 * Zero process.exit() — lança exceção ou retorna erro estruturado.
 */

import { discoverPlugin } from './discover.mjs';
import { buildContext } from './context.mjs';
import { validatePlugin, validateResultItem } from './validate.mjs';
import { ConfigError } from '../lib/errors.mjs';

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
  const retryCommand = `senescal ${domain} ${action} ${subcommand}`;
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
      startMs, dryRun: ctx.args.dryRun, unexpected: true,
      message: `Falha ao carregar plugin: ${err.message}`,
      rawError: err.message,
      fixHint: `Erro ao importar o módulo do plugin. Verifique o arquivo do plugin; \`senescal list ${domain}\` lista os plugins válidos de ${domain}.`,
    });
  }

  if (!plugin) {
    return makeErrorResponse({
      domain, action, subcommand, retryCommand,
      startMs, dryRun: ctx.args.dryRun, unexpected: false,
      message: `Plugin não encontrado: senescal ${domain} ${action} ${subcommand}`,
      rawError: null,
      fixHint: `\`senescal list ${domain}\` lista os subcommands disponíveis de ${domain}.`,
    });
  }

  // Valida a FORMA do plugin: rejeita run() ausente, severity inválida,
  // when/description/supports_dry_run com tipo errado. Contrato explícito.
  const shape = validatePlugin(plugin);
  if (!shape.ok) {
    return makeErrorResponse({
      domain, action, subcommand, retryCommand,
      startMs, dryRun: ctx.args.dryRun, unexpected: false,
      message: `Plugin inválido: ${shape.errors.join('; ')}`,
      rawError: null,
      fixHint: `Corrija o export default do plugin ${domain}/${action}/${subcommand} (contrato esperado: name, run(ctx), when[], supports_dry_run — ver validatePlugin em _engine/validate.mjs).`,
    });
  }

  // Execução
  let pluginResult;
  try {
    pluginResult = await plugin.run(ctx);
  } catch (err) {
    return makePluginErrorResponse(err, { domain, action, subcommand, retryCommand, startMs, dryRun: ctx.args.dryRun });
  }

  // Normaliza resultado do plugin
  const severity = plugin.severity ?? 'error';
  const results = normalizeResults(pluginResult, plugin);
  const status = computeStatus(results, severity);
  const durationMs = Date.now() - startMs;

  // Se o status global for error, garante que todos os resultados marquem ok=false
  if (status === 'error') {
    for (const r of results) {
      r.ok = false;
    }
  }

  // Valida a FORMA de cada resultado contra o schema. A normalização já é
  // tolerante (não quebra), mas violações reais (ex.: details não-array) viram
  // sinal estruturado: logado em verbose e exposto em `schema_violations`.
  const verbose = ctx.args.flags?.verbose === true || ctx.args.flags?.v === true;
  const schemaViolations = [];
  for (const r of results) {
    const v = validateResultItem(r);
    if (v.length) {
      schemaViolations.push({ name: r.name, violations: v });
      if (verbose) ctx.log.warn(`[schema] ${r.name}: ${v.join('; ')}`);
    }
  }

  const openQuestions = results.flatMap(r => r.open_questions ?? []);

  return {
    schema_version: 1,
    domain,
    action,
    subcommand,
    status,
    duration_ms: durationMs,
    dry_run: ctx.args.dryRun,
    results,
    retry_command: retryCommand,
    unexpected: false,
    open_questions: openQuestions,
    ...(schemaViolations.length ? { schema_violations: schemaViolations } : {}),
  };
}

// ─── helpers ─────────────────────────────────────────────────────────────────

function normalizeResults(raw, plugin) {
  if (!raw || typeof raw !== 'object') {
    raw = { ok: Boolean(raw) };
  }

  // Plugins podem retornar um array de resultados ou { ok, results: [...] }
  const source = Array.isArray(raw) ? raw : (raw.results ?? [raw]);

  const pluginName = plugin.name ?? 'unknown';

  return source.map(item => {
    if (!item || typeof item !== 'object') {
      item = { ok: Boolean(item) };
    }
    const ok = item.ok ?? false;
    return {
      name:           item.name ?? pluginName,
      ok,
      message:        item.message ?? null,
      fix_hint:       item.fix_hint ?? null,
      details:        item.details ?? [],
      open_questions: item.open_questions ?? [],
      // campos extras passados pelo plugin são preservados
      ...Object.fromEntries(
        Object.entries(item).filter(([k]) =>
          !['name', 'ok', 'message', 'fix_hint', 'details', 'open_questions'].includes(k)
        )
      ),
    };
  });
}

function computeStatus(results, severity) {
  const hasError = results.some(r => !r.ok && (r.severity ?? severity) === 'error');
  if (hasError) return 'error';

  const hasWarn = results.some(r => !r.ok && (r.severity ?? severity) === 'warn');
  if (hasWarn) return 'warn';

  return 'ok';
}

/**
 * Monta a resposta de erro de um throw em plugin.run(ctx) — caminho único.
 * - ConfigError (config/env ausente — o operador conserta) → unexpected:false,
 *   message real e fixHint do erro.
 * - Erro ESPERADO (`err.expected === true`, ex.: GhApiError — o GitHub recusou a
 *   escrita): mensagem já é clara e carrega `fixHint` próprio; headline vira
 *   message e o restante vira details/rawError. Não é bug do plugin.
 * - Qualquer outro throw → comportamento histórico (unexpected:true +
 *   'Erro não mapeado no plugin').
 */
export function makePluginErrorResponse(err, meta) {
  const { domain, action, subcommand, retryCommand, startMs, dryRun } = meta;
  if (err instanceof ConfigError) {
    return makeErrorResponse({
      domain, action, subcommand, retryCommand,
      startMs, dryRun, unexpected: false,
      message: err.message,
      rawError: err.message,
      fixHint: err.fixHint ? err.fixHint : null,
    });
  }
  if (err?.expected === true) {
    const [headline, ...rest] = String(err.message).split('\n');
    return makeErrorResponse({
      domain, action, subcommand, retryCommand,
      startMs, dryRun, unexpected: false,
      message: headline,
      rawError: rest.join('\n') || null,
      fixHint: err.fixHint ?? err.fix_hint ?? null,
      details: rest.map((l) => l.trim()).filter(Boolean),
    });
  }
  return makeErrorResponse({
    domain, action, subcommand, retryCommand,
    startMs, dryRun, unexpected: true,
    message: 'Erro não mapeado no plugin',
    rawError: err instanceof Error ? err.message : String(err),
    fixHint: `Erro inesperado dentro do plugin ${domain}/${action}/${subcommand} — veja rawError para o stack. Se persistir, é bug do senescal; abra uma issue.`,
  });
}

function makeErrorResponse({ domain, action, subcommand, retryCommand, startMs, dryRun, unexpected, message, rawError, fixHint, details = [] }) {
  return {
    schema_version: 1,
    domain,
    action,
    subcommand,
    status: 'error',
    duration_ms: Date.now() - startMs,
    dry_run: dryRun ?? false,
    results: [
      {
        name:           `${domain}-${action}-${subcommand}`,
        ok:             false,
        message,
        fix_hint:       fixHint ?? null,
        details,
        open_questions: [],
        ...(rawError ? { raw_error: rawError } : {}),
      },
    ],
    retry_command: retryCommand,
    unexpected,
    open_questions: [],
  };
}
