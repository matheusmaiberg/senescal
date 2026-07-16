/**
 * setup/check/personas — Diagnóstico dedicado das personas configuradas.
 *
 * Comando: prismanage setup check personas [--json]
 *
 * Além de validar os tokens (checkPersonaTokens, já incluído no preflight
 * geral de `setup check tokens`), confirma best-effort que cada `githubLogin`
 * existe de fato no GitHub (`gh api users/<login>`). Read-only; falha de rede
 * na checagem de login vira `warn` (não `error`) — degrada gracioso, mesma
 * filosofia de setup/check/github.mjs.
 *
 * severity: 'warn' — personas são um recurso opcional (projeto funciona sem
 * elas, em single-identity); pendência aqui não deveria bloquear outros fluxos.
 */

import { checkPersonaTokens } from '../../lib/tokens.mjs';
import { resolvePersonas } from '../../github/lib/github.mjs';
import { ghCli } from '../../github/lib/sh.mjs';

export default {
  name: 'setup-check-personas',
  description: 'Diagnóstico dedicado das personas configuradas (tokens + login existe no GitHub)',
  severity: 'warn',
  when: ['manual'],

  async run() {
    const personas = resolvePersonas();
    const roles = Object.keys(personas);

    const details = [];
    const problems = [];
    const hints = [];
    const ok = (m) => details.push(`✓ ${m}`);
    const bad = (m, hint) => { details.push(`✗ ${m}`); problems.push(m); if (hint) hints.push(hint); };
    const warn = (m) => details.push(`⚠ ${m}`);

    if (roles.length === 0) {
      return {
        ok: true,
        message: 'agents.personas não configurado — projeto opera em single-identity (comportamento de hoje)',
        details: ['• nenhuma persona configurada'],
        open_questions: [],
      };
    }

    // 1. Tokens (mesma checagem do preflight geral, mas relatada por persona aqui)
    for (const result of checkPersonaTokens()) {
      if (result.ok) ok(`${result.name}: ${result.detail}`);
      else bad(`${result.name}: ${result.detail}`, result.fix);
    }

    // 2. Confirma que cada githubLogin existe de fato (best-effort, degrada gracioso)
    for (const role of roles) {
      const persona = personas[role];
      const login = persona?.githubLogin;
      if (!login) {
        ok(`persona:${role} — leve (sem conta própria): assina "${persona?.name}" com a sessão gh do dono`);
        continue;
      }

      try {
        ghCli(['api', `users/${login}`, '-q', '.login'], { timeout: 10000 });
        ok(`persona:${role} — conta "${login}" existe no GitHub`);
      } catch (err) {
        // Rede/gh indisponível ou login realmente não existe — não sabemos qual
        // sem inspecionar o erro; tratamos como warn (não bloqueia), pedindo
        // confirmação manual em vez de fail-loud numa checagem best-effort.
        warn(`persona:${role} — não foi possível confirmar a conta "${login}" no GitHub (${err.message.split('\n')[0]})`);
      }
    }

    return {
      ok: problems.length === 0,
      message: problems.length === 0
        ? `${roles.length} persona(s) configurada(s), tokens ok`
        : `${problems.length} pendência(s) nas personas configuradas`,
      fix_hint: hints[0] ?? null,
      details,
      open_questions: [],
    };
  },
};
