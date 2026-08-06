#!/usr/bin/env node
/**
 * engine/runner.mjs — Engine central dos hooks.
 *
 * Responsabilidade ÚNICA:
 *   1. Lê stdin (payload do Claude Code)
 *   2. Carrega config + regras habilitadas para o evento
 *   3. Executa regras em ordem de prioridade (maior primeiro)
 *   4. Devolve o output JSON da primeira regra que produzir resultado
 *   5. Se nenhuma regra casar → silencioso (exit 0, sem output)
 *
 * Fail-open POR CONSTRUÇÃO: qualquer erro em qualquer regra é engolido e a
 * regra seguinte é tentada. Só o último recurso (engine inteira quebrada)
 * também é engolido pelo try no main.
 *
 * Interface de uma regra (rules/<name>.mjs):
 *   export const meta = { name, events: ['PreToolUse'|'PostToolUse'|...] }
 *   export function matches(input, config) → boolean
 *   export function execute(input, config) → object|null (output JSON)
 *
 * Prioridade: maior = roda primeiro. Deny rules têm prioridade alta (~80-200);
 * hint/warn rules têm prioridade baixa (~10-50). Primeira regra que produzir
 * resultado NON-NULL ganha (deny prioritário sobre hint por construção).
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { loadConfig } from './config-loader.mjs';

const HOOKS_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

// Suporta múltiplos diretórios de rules: rules-custom/ (prioridade alta, customizações
// do projeto) → rules/ (padrão, provisionado). Se rules-custom/ não existe, ignora
// silenciosamente (fail-open). Se uma rule com o mesmo name existe em ambos, a de
// rules-custom sobrescreve a de rules/.
const RULES_DIRS = [
  path.join(HOOKS_DIR, 'rules-custom'), // customizações do projeto (não commitado)
  path.join(HOOKS_DIR, 'rules'),        // padrão (provisionado)
];

// Cache module-level de loadRules (TTL 30s). Rules são estáticas em runtime;
// o cache evita re-importar e re-parsear os arquivos a cada PreToolUse.
let _rulesCache = new Map(); // key → { rules, ts }
const CACHE_TTL = 30_000;

/**
 * Descobre e carrega todas as regras dos diretórios RULES_DIRS. Cada arquivo .mjs
 * que exporta `meta` com `events` é considerado uma regra. Fail-open por regra:
 * arquivo quebrado é pulado sem afetar as outras.
 *
 * NOTA: Eventos vêm do `meta.events` de cada rule file (NÃO do config.json).
 * O config.json controla apenas `enabled`, `priority` e parâmetros da rule.
 *
 * @param {string[]} events — filtra só regras que declaram suportar este evento
 * @param {object} config — config.json (para checar enabled/disabled)
 * @returns {Array<{meta, matches, execute, config}>}
 */
async function loadRules(events, config) {
  const cacheKey = JSON.stringify(events);
  const cached = _rulesCache.get(cacheKey);
  if (cached && (Date.now() - cached.ts < CACHE_TTL)) {
    return cached.rules;
  }

  const rules = [];
  const seenNames = new Set(); // dedup por name: rules-custom sobrescreve rules

  for (const dir of RULES_DIRS) {
    let files;
    try {
      files = fs.readdirSync(dir).filter(f => f.endsWith('.mjs'));
    } catch {
      continue; // diretório ausente → ignora (fail-open)
    }

    for (const file of files) {
      try {
        const mod = await import(pathToFileURL(path.join(dir, file)).href);
        if (!mod.meta?.name || !Array.isArray(mod.meta.events)) continue;
        // Interseção: a regra declara eventos? Este evento está na lista?
        if (!mod.meta.events.some(e => events.includes(e))) continue;
        // Config habilita?
        const ruleConfig = config.rules?.[mod.meta.name];
        if (ruleConfig?.enabled === false) continue;
        if (typeof mod.matches !== 'function' || typeof mod.execute !== 'function') continue;

        // Dedup por name: se já vimos uma rule com esse name (de rules-custom), pula
        if (seenNames.has(mod.meta.name)) continue;
        seenNames.add(mod.meta.name);

        rules.push({
          meta: mod.meta,
          matches: mod.matches,
          execute: mod.execute,
          config: ruleConfig || {},
        });
      } catch {
        // fail-open: regra quebrada não bloqueia as outras
      }
    }
  }

  // Ordena por prioridade DESC (maior primeiro); default 50
  rules.sort((a, b) => (b.meta.priority ?? b.config?.priority ?? 50) - (a.meta.priority ?? a.config?.priority ?? 50));

  // Armazena no cache
  _rulesCache.set(cacheKey, { rules, ts: Date.now() });
  return rules;
}

/**
 * Executa o pipeline completo para um evento.
 * @param {string[]} events — ex.: ['PreToolUse'] ou ['SessionStart']
 * @param {object} input — payload do Claude Code (lido pelo entry-point)
 * @returns {Promise<void>} — escreve output JSON no stdout se alguma regra casar
 */
export async function run(events, input = {}) {
  const config = loadConfig();
  const rules = await loadRules(events, config);

  // Limpa entries expiradas do cache (evita leak em runtime longo)
  const now = Date.now();
  for (const [k, v] of _rulesCache) {
    if (now - v.ts > CACHE_TTL) _rulesCache.delete(k);
  }

  // Combina outputs se qualquer rule do evento declara outputMode 'combine'
  // (default: 'first-match'). SessionStart/SessionEnd combinam (múltiplas regras
  // podem produzir hints); PreToolUse/PostToolUse param na primeira (deny prioritário).
  const combine = rules.some(r => r.meta.outputMode === 'combine');

  // Contexto compartilhado: config + cwd (do payload ou process.cwd())
  const ctx = { ...config, cwd: input.cwd || process.cwd() };

  const outputs = [];
  for (const rule of rules) {
    try {
      if (!rule.matches(input, { ...ctx, rule: rule.config })) continue;
      const output = await rule.execute(input, { ...ctx, rule: rule.config });
      if (!output) continue;
      if (combine) {
        outputs.push(output);
      } else {
        process.stdout.write(JSON.stringify(output) + '\n');
        return;
      }
    } catch {
      // fail-open: regra quebrou → tenta a próxima
    }
  }

  if (combine && outputs.length > 0) {
    // Combina múltiplos additionalContext numa única mensagem
    const contexts = outputs
      .map(o => o.hookSpecificOutput?.additionalContext)
      .filter(Boolean);
    if (contexts.length === 0) return;
    const eventName = outputs[0].hookSpecificOutput?.hookEventName || events[0];
    process.stdout.write(JSON.stringify({
      hookSpecificOutput: {
        hookEventName: eventName,
        additionalContext: contexts.join('\n\n'),
      },
    }) + '\n');
  }
}
