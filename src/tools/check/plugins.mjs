/**
 * tools/check/plugins — Valida o contrato de TODOS os plugins descobertos.
 *
 * Comando: prismanage tools check plugins  (ou: prismanage check tools)
 *
 * Carrega cada plugin e verifica o contrato mínimo: default export objeto,
 * description, run(), action válida, e severity coerente nos checks. Pega
 * plugin mal-formado/quebrado cedo (o discover só sinaliza erro de import).
 * severity: 'error'.
 */

import { discoverAll, discoverPlugin } from '../../_engine/discover.mjs';

const VALID_ACTIONS = new Set(['check', 'make', 'run', 'sync', 'list']);
const VALID_SEVERITY = new Set(['error', 'warn']);

export default {
  name: 'tools-check-plugins',
  description: 'Valida o contrato de todos os plugins (metadata, action, run)',
  severity: 'error',
  when: ['manual', 'pre-push'],

  async run() {
    const all = await discoverAll();
    const problems = [];
    let okCount = 0;

    for (const meta of all) {
      const id = `${meta.domain} ${meta.action} ${meta.subcommand}`;

      if (meta.load_error) { problems.push(`${id}: erro ao importar o módulo`); continue; }
      if (!VALID_ACTIONS.has(meta.action)) { problems.push(`${id}: action inválida "${meta.action}"`); continue; }

      let mod;
      try {
        mod = await discoverPlugin(meta.domain, meta.action, meta.subcommand);
      } catch (err) {
        problems.push(`${id}: falha ao carregar (${err.message})`);
        continue;
      }

      const errs = [];
      if (!mod || typeof mod !== 'object') {
        errs.push('sem default export objeto');
      } else {
        if (typeof mod.run !== 'function') errs.push('faltando run()');
        if (!mod.description) errs.push('faltando description');
        if (mod.when !== undefined && !Array.isArray(mod.when)) errs.push('when não é array');
        if (meta.action === 'check' && !VALID_SEVERITY.has(mod.severity)) {
          errs.push(`check precisa de severity 'error'|'warn' (tem: ${mod.severity ?? 'nenhuma'})`);
        }
      }

      if (errs.length) problems.push(`${id}: ${errs.join('; ')}`);
      else okCount++;
    }

    return {
      ok: problems.length === 0,
      message: problems.length === 0
        ? `${okCount} plugin(s) válido(s)`
        : `${problems.length} plugin(s) com problema de contrato`,
      fix_hint: problems.length ? 'Veja o contrato em scripts/src/_templates/' : null,
      details: problems.length ? problems : [`${okCount} plugins ok`],
      open_questions: [],
    };
  },
};
