/**
 * _engine/actions.mjs — Fonte ÚNICA das actions válidas do roteamento.
 *
 * Consumidores: bin/prismanage.mjs (dispatch), _engine/discover.mjs (registro
 * por filesystem) e tools/check/plugins.mjs (validação de contrato).
 * Antes eram três listas duplicadas — e a do checker dessincronizou (guard,
 * create). Zero deps: importável de qualquer camada sem custo.
 */

export const VALID_ACTIONS = new Set(['check', 'make', 'sync', 'run', 'list', 'create', 'guard', 'phase']);
