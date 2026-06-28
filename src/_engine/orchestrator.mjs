/**
 * _engine/orchestrator.mjs — Orquestrador de checks por domain
 *
 * prismanage check <domain> → descobre todos os plugins check/ do domain,
 * executa em sequência, e retorna resultado agregado.
 *
 * Falha fast: para no primeiro check com severity 'error' que retorna ok: false.
 */

import { discoverAll } from './discover.mjs';
import { runPlugin } from './runner.mjs';
import { getActiveMilestoneDocPath } from '../github/lib/milestones.mjs';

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

  // Descobre todos os plugins
  const allPlugins = await discoverAll();
  const checks = allPlugins.filter(
    p => p.domain === domain && p.action === 'check'
  );

  const milestone = getActiveMilestoneDocPath(process.cwd());

  if (checks.length === 0) {
    return {
      schema_version: 1,
      status: 'ok',
      domain,
      action: 'check',
      duration_ms: Date.now() - startMs,
      message: `Nenhum check encontrado para domain "${domain}"`,
      results: [],
      milestone,
    };
  }

  // Executa todos os checks em paralelo para máxima velocidade
  const settled = await Promise.allSettled(
    checks.map(check =>
      runPlugin(
        check.domain,
        check.action,
        check.subcommand,
        verbose ? ['--verbose'] : [],
        { jsonMode }
      )
    )
  );

  const results = settled.map((outcome, i) => {
    const check = checks[i];
    if (outcome.status === 'rejected') {
      return {
        subcommand: check.subcommand,
        status: 'error',
        message: `Falha ao executar: ${outcome.reason?.message ?? outcome.reason}`,
        details: [],
        fix_hint: null,
      };
    }
    const result = outcome.value;
    const status = result.status === 'error' ? 'error'
                 : result.status === 'warn'  ? 'warn'
                 : 'ok';
    return {
      subcommand: check.subcommand,
      status,
      message:  result.results?.[0]?.message || result.message || '',
      details:  result.results?.[0]?.details  || [],
      fix_hint: result.results?.[0]?.fix_hint  || null,
    };
  });

  const overallStatus = results.some(r => r.status === 'error') ? 'error'
                      : results.some(r => r.status === 'warn')  ? 'warn'
                      : 'ok';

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
