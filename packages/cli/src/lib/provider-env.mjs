/**
 * lib/provider-env.mjs — Semântica ÚNICA do `env` que o prismanage escreve no
 * settings.json do Claude Code. Fonte única consumida por setup/run/providers e
 * setup/run/claude (evita duplicar strip/merge — e drift entre eles).
 *
 * Invariantes:
 *   - Segredo (ANTHROPIC_AUTH_TOKEN/API_KEY) NUNCA vai para disco.
 *   - Chaves GERENCIADAS por nós são sempre refrescadas (não ficam stale na troca
 *     de provider) e REMOVIDAS quando o novo provider não as emite.
 *   - Chaves do usuário (fora de MANAGED) nunca são tocadas (só adicionadas se
 *     ausentes, ou com --overwrite).
 */

/** Segredos: jamais entram em settings.json. */
export const SECRET_ENV_KEYS = new Set(['ANTHROPIC_AUTH_TOKEN', 'ANTHROPIC_API_KEY']);

/** Chaves que o prismanage gerencia no `env` do settings.json (não-secretas). */
export const MANAGED_ENV_KEYS = new Set([
  'ANTHROPIC_BASE_URL',
  'ANTHROPIC_MODEL',
  'ANTHROPIC_DEFAULT_FABLE_MODEL',
  'ANTHROPIC_DEFAULT_OPUS_MODEL',
  'ANTHROPIC_DEFAULT_SONNET_MODEL',
  'ANTHROPIC_DEFAULT_HAIKU_MODEL',
  'CLAUDE_CODE_AUTO_COMPACT_WINDOW',
  'CLAUDE_CODE_SUBAGENT_MODEL',
]);

/** Remove chaves secretas do bloco de sessão antes de virar snippet de settings. */
export function toSettingsEnv(sessionEnv) {
  const env = {};
  for (const [k, v] of Object.entries(sessionEnv)) {
    if (!SECRET_ENV_KEYS.has(k)) env[k] = v;
  }
  return env;
}

/**
 * Mescla `snippet` (saída de toSettingsEnv) no `target` (settings.json atual).
 *
 * Regras:
 *   - MANAGED presente no snippet  → define (sempre refresca; conta em `set`).
 *   - MANAGED ausente no snippet   → remove do target (não deixa stale; `removed`).
 *   - não-MANAGED (chave do usuário) → só adiciona se ausente, ou com `overwrite`
 *     (senão `kept`).
 *
 * @returns {{ merged:object, set:string[], removed:string[], kept:string[] }}
 */
export function mergeManagedEnv(target, snippet, { overwrite = false } = {}) {
  const merged = { ...target, env: { ...(target.env || {}) } };
  const set = [];
  const removed = [];
  const kept = [];

  for (const k of MANAGED_ENV_KEYS) {
    if (Object.prototype.hasOwnProperty.call(snippet, k)) {
      if (merged.env[k] !== snippet[k]) {
        merged.env[k] = snippet[k];
        set.push(k);
      } else {
        kept.push(k);
      }
    } else if (k in merged.env) {
      delete merged.env[k];
      removed.push(k);
    }
  }

  for (const [k, v] of Object.entries(snippet)) {
    if (MANAGED_ENV_KEYS.has(k)) continue;
    if (overwrite || merged.env[k] === undefined) {
      merged.env[k] = v;
      set.push(k);
    } else {
      kept.push(k);
    }
  }

  return { merged, set, removed, kept };
}
