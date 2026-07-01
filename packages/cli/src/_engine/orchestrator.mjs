/**
 * _engine/orchestrator.mjs — Orquestrador de checks por domain
 *
 * prismanage check <domain> -> descobre todos os plugins check/ do domain,
 * executa em sequencia, e retorna resultado agregado.
 *
 * Falha fast: para no primeiro check com severity 'error' que retorna ok: false.
 */

import { discoverAll } from './discover.mjs';
import { runPlugin } from './runner.mjs';
import { getActiveMilestoneDocPath } from '../github/lib/milestones.mjs';
import { resolveProjectRoot } from './root.mjs';

const DEFAULT_TIMEOUT_MS = 120_000;

function withTimeout(promise, ms, label) {
  const timeout = new Promise((_, reject) => {
    const id = setTimeout(() => reject(new Error(`Timeout (${ms}ms): ${label}`)), ms);
    promise.finally(() => clearTimeout(id)).catch(() => {});
  });
  return Promise.race([promise, timeout]);
}

/**
 * Roda todos os checks de um domain.
 *
 * @param {string} domain
 * @param {{ jsonMode?: boolean, verbose?: boolean }} opts
 * @returns {Promise<object>}
 */
export async function runChecksForDomain(domain, opts = {}) {
  const { jsonMode = false, verbose = false } = opts;
  const startMs = Date.now();

  const allPlugins = await discoverAll();
  const checks = allPlugins.filter(
    p => p.domain === domain && p.action === 'check'
  );

  if (checks.length === 0) {
    return {
      schema_version: 1,
      status: 'ok',
      domain,
      action: 'check',
      duration_ms: Date.now() - startMs,
      message: `Nenhum check encontrado para domain "${domain}"`,
      results: [],
      milestone: null,
    };
  }

  const results = [];

  for (const check of checks) {
    const pluginArgs = verbose ? ['--verbose'] : [];
    const label = `${check.domain}/${check.action}/${check.subcommand}`;

    let result;
    try {
      result = await withTimeout(
        runPlugin(check.domain, check.action, check.subcommand, pluginArgs, { jsonMode }),
        DEFAULT_TIMEOUT_MS,
        label,
      );
    } catch (err) {
      result = {
        status: 'error',
        message: `Falha ao executar: ${err.message}`,
        results: [],
      };
    }

    const status = result.status === 'error' ? 'error'
                 : result.status === 'warn'  ? 'warn'
                 : 'ok';

    const firstResult = result.results?.[0];
    results.push({
      subcommand: check.subcommand,
      status,
      message: firstResult?.message || result.message || '',
      details: firstResult?.details || result.details || [],
      fix_hint: firstResult?.fix_hint || result.fix_hint || null,
    });

    if (check.severity === 'error' && status === 'error') {
      break;
    }
  }

  const overallStatus = results.some(r => r.status === 'error') ? 'error'
                      : results.some(r => r.status === 'warn')  ? 'warn'
                      : 'ok';

  const milestone = getActiveMilestoneDocPath(resolveProjectRoot());

  return {
    schema_version: 1,
    status: overallStatus,
    domain,
    action: 'check',
    duration_ms: Date.now() - startMs,
    message: `${checks.length} check(s) executado(s): ${results.filter(r => r.status === 'ok').length} ok, ${results.filter(r => r.status === 'warn').length} warn, ${results.filter(r => r.status === 'error').length} error`,
    results,
    milestone,
  };
}
