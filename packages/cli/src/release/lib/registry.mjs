/**
 * release/lib/registry.mjs — Fábrica/registry de adaptadores de target
 *
 * Registro centralizado de todos os targets implementados.
 * Futuros adaptadores (vite, next, wrangler) serão adicionados aqui.
 * NUNCA crie stubs — só registre adaptadores completamente implementados.
 */

import { assertTarget } from './contracts/ReleaseTarget.mjs';
import { npmTarget } from './targets/npm.mjs';

// Valida todos os adaptadores na carga do módulo (fail-loud imediato)
const TARGETS = new Map([
  ['npm', assertTarget(npmTarget)],
]);

// ─── getTarget ────────────────────────────────────────────────────────────────

/**
 * Retorna o adaptador pelo slug.
 * Erro descritivo se o target não estiver implementado.
 *
 * @param {string} slug — ex.: 'npm'
 * @returns {import('./contracts/ReleaseTarget.mjs').ReleaseTarget}
 * @throws {Error}
 */
export function getTarget(slug) {
  const target = TARGETS.get(slug);
  if (!target) {
    const implemented = [...TARGETS.keys()].join(', ');
    throw new Error(
      `target '${slug}' não implementado — implementados: ${implemented}\n` +
      'Targets futuros (vite/next/wrangler) ainda não estão disponíveis.'
    );
  }
  return target;
}

// ─── detectTarget ─────────────────────────────────────────────────────────────

/**
 * Detecta automaticamente o target a partir do diretório.
 * Retorna o primeiro adaptador cujo detect() retorna true.
 *
 * @param {string} dir — diretório a inspecionar
 * @returns {import('./contracts/ReleaseTarget.mjs').ReleaseTarget}
 * @throws {Error} se nenhum target for detectado
 */
export function detectTarget(dir) {
  for (const target of TARGETS.values()) {
    if (target.detect(dir)) return target;
  }

  const implemented = [...TARGETS.keys()].join(', ');
  throw new Error(
    `Nenhum target detectado automaticamente em "${dir}".\n` +
    `Especifique manualmente com --target <slug>. Implementados: ${implemented}`
  );
}
