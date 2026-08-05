#!/usr/bin/env node
/**
 * engine/config-loader.mjs — Carrega e resolve config.json dos hooks.
 *
 * Fail-open: arquivo ausente ou JSON inválido → config default vazia (nenhuma
 * regra ativa). O engine permite tudo nesse caso (fail-open global).
 *
 * Resolve overrides: config pode vir de 2 fontes (a canônica é
 * .claude/hooks/config.json; se o projeto tiver .prismanage/hooks-overrides.json
 * os valores são mergeados por cima — útil para máquinas/ambientes específicos
 * sem tocar no config commitado).
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HOOKS_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

/** Config default: fail-open, sem regras. */
const DEFAULT_CONFIG = {
  version: 1,
  defaults: { failOpen: true, timeout: 15000 },
  rules: {},
};

/**
 * Lê e parseia um JSON, retornando null em qualquer erro (fail-open).
 * @param {string} filePath
 * @returns {object|null}
 */
function safeReadJson(filePath) {
  try {
    return JSON.parse(fs.readFileSync(filePath, 'utf8'));
  } catch {
    return null;
  }
}

/**
 * Merge profundo de 2 objetos planos (1 nível de nested rules). Valores de
 * `override` sobrepõem `base`; chaves novas são adicionadas. Arrays são
 * substituídos (não concatenados).
 * @param {object} base
 * @param {object} override
 * @returns {object}
 */
export function mergeConfigs(base, override) {
  if (!override) return base;
  const out = { ...base };
  for (const [key, val] of Object.entries(override)) {
    if (key === 'rules' && typeof val === 'object' && val !== null) {
      out.rules = { ...(base.rules || {}), ...val };
    } else {
      out[key] = val;
    }
  }
  return out;
}

/**
 * Carrega o config canônico (.claude/hooks/config.json) + overrides opcionais
 * (.prismanage/hooks-overrides.json) e mergeia. Fail-open em cada leitura.
 * @returns {object}
 */
export function loadConfig() {
  const canonical = safeReadJson(path.join(HOOKS_DIR, 'config.json'));
  const overridesPath = path.join(HOOKS_DIR, '..', '..', '.prismanage', 'hooks-overrides.json');
  const overrides = safeReadJson(overridesPath);
  return mergeConfigs(canonical || DEFAULT_CONFIG, overrides);
}

/**
 * Retorna a configuração de uma regra específica, ou null se ausente/
 * desabilitada. Útil para rules que precisam de parâmetros.
 * @param {object} config
 * @param {string} ruleName
 * @returns {object|null}
 */
export function getRuleConfig(config, ruleName) {
  const rule = config.rules?.[ruleName];
  if (!rule || rule.enabled === false) return null;
  return rule;
}
