/**
 * rules/env-var-leak.mjs — Vazamento de env var sensível em shell.
 *
 * Bloqueia (PreToolUse, Bash) atribuição `NOME=valor` de var sensível nas
 * formas em que ela vira variável de ambiente:
 *   1. após `export`/`declare -x`/`local` — `export ANTHROPIC_API_KEY=sk-...`
 *   2. como prefixo(s) do comando — `ANTHROPIC_API_KEY=... node script.js`
 *   3. após o verbo `env` — `env ANTHROPIC_API_KEY=... node script.js`
 *
 * Exportar uma API key capturada de outro provider quebra a sessão OAuth
 * (401 em todas as chamadas) e token em claro no comando pode vazar p/
 * log/row. O deny nomeia a var e o motivo específico, com a remediação certa.
 *
 * Fail-open total: sem `=` (export VAR sozinho), `unset` (o fix), literal
 * entre aspas ou argumento comum → permite. Nenhum spawn/rede — detecção
 * pura sobre o tokenizador compartilhado (o nome antes do `=` é o sinal,
 * mesmo com o valor mascarado/entre aspas).
 *
 * ═══════════════════════════════════════════════════════════════════════════
 * PARA AGENTES — COMO SE PORTAR:
 * ═══════════════════════════════════════════════════════════════════════════
 *
 * ❌ Este hook bloqueia APENAS env vars sensíveis (config sensitiveVars):
 *    - export ANTHROPIC_API_KEY=...       → negado
 *    - ANTHROPIC_API_KEY=... node s.js    → negado
 *    - env GITHUB_TOKEN=... gh api user   → negado
 *
 * ✅ Permitido:
 *    - export NODE_ENV=production / export DEBUG=true (não sensíveis)
 *    - unset ANTHROPIC_API_KEY            (é o fix — nunca bloqueia)
 *    - export ANTHROPIC_API_KEY           (sem valor/atribuição)
 *
 * 💡 Se recebeu deny: siga a remediação da mensagem (OAuth/gh auth/wrangler
 *    auth) em vez de re-exportar a var.
 * Ver cheatsheet completo: .claude/hooks/HOOKS-CHEATSHEET.md
 * ═══════════════════════════════════════════════════════════════════════════
 */

import { parseCommand } from '../conditions/command-matches.mjs';
import { deny } from '../actions/deny.mjs';

export const meta = {
  name: 'env-var-leak',
  events: ['PreToolUse'],
  priority: 180, // segurança vence: deny antes das demais rules
};

/**
 * Default var→razão. Espelhado em hooks/config.json (sensitiveVars) — hooks
 * rodam standalone sem node_modules, então a tabela mora aqui e no config.
 * `rule.sensitiveVars` presente substitui o default (molde positional-before-flags).
 */
export const DEFAULT_SENSITIVE_VARS = Object.freeze({
  ANTHROPIC_API_KEY:
    'Anthropic é OAuth (claude.ai), sem API key; exportar key capturada vaza key de outro provider → 401',
  CLOUDFLARE_API_TOKEN:
    'use wrangler auth (config/cache.json); exportar token em clear é risco de segurança',
  GITHUB_TOKEN:
    'use gh auth (token já configurado); exportar em clear é risco de segurança',
});

const ASSIGNMENT_RE = /^([A-Za-z_][A-Za-z0-9_]*)=/;

/** Nome nu do verbo (sem diretório): `/usr/bin/env` → `env`. */
function verbOf(token) {
  return String(token ?? '').split(/[\\/]/).pop();
}

/**
 * Normaliza a tabela de sensíveis em Map var→razão.
 * Aceita o mapa var→razão do config (default quando ausente), Map, ou
 * lista de nomes/objetos {var|name, reason}.
 * @param {unknown} sensitiveVars
 * @returns {Map<string, string>}
 */
function resolveSensitiveVars(sensitiveVars) {
  if (sensitiveVars == null) return new Map(Object.entries(DEFAULT_SENSITIVE_VARS));
  if (sensitiveVars instanceof Map) {
    return new Map([...sensitiveVars].map(([k, v]) => [k, typeof v === 'string' ? v : String(v?.reason ?? '')]));
  }
  if (Array.isArray(sensitiveVars)) {
    const map = new Map();
    for (const item of sensitiveVars) {
      if (typeof item === 'string') map.set(item, '');
      else if (item && typeof item === 'object') {
        const name = item.var ?? item.name;
        if (name) map.set(String(name), typeof item.reason === 'string' ? item.reason : '');
      }
    }
    return map;
  }
  if (typeof sensitiveVars === 'object') {
    return new Map(
      Object.entries(sensitiveVars).map(([k, v]) => [
        k,
        typeof v === 'string' ? v : String(v?.reason ?? ''),
      ]),
    );
  }
  return new Map(Object.entries(DEFAULT_SENSITIVE_VARS));
}

function assignmentHit(token, table) {
  const m = ASSIGNMENT_RE.exec(token);
  if (!m || !table.has(m[1])) return null;
  return { var: m[1], reason: table.get(m[1]) ?? '' };
}

/**
 * Decisão pura: devolve { var, reason } da 1ª atribuição sensível, ou null.
 *
 * Por segmento de parseCommand (words mascaradas), só contam atribuições
 * nas formas que viram env var: após export/declare/local (varrendo os
 * tokens seguintes, flags inclusas), como prefixo(s) do comando, ou após
 * `env` (pulando suas opções, ex.: -i/-u NOME). Match exige `=` logo após
 * o nome — `--flag`/argumento comum nunca casam, e `unset` nem entra na
 * varredura (é o fix).
 *
 * @param {string} cmd
 * @param {object|Map|string[]} [sensitiveVars] — mapa var→razão (default: DEFAULT_SENSITIVE_VARS)
 * @returns {{ var: string, reason: string } | null}
 */
export function findSensitiveEnvAssignment(cmd, sensitiveVars) {
  const table = resolveSensitiveVars(sensitiveVars);
  if (table.size === 0) return null;
  for (const seg of parseCommand(String(cmd ?? ''))) {
    const words = seg.words ?? [];
    if (!words[0]) continue;
    const verb = verbOf(words[0]);

    if (verb === 'export' || verb === 'declare' || verb === 'local') {
      for (let i = 1; i < words.length; i++) {
        const hit = assignmentHit(words[i], table);
        if (hit) return hit;
      }
      continue;
    }

    if (verb === 'env') {
      for (let i = 1; i < words.length; i++) {
        const token = words[i];
        if (token === '-u' || token === '-C' || token === '--chdir') { i++; continue; }
        if (token.startsWith('-')) continue; // opção do env (-i, -uNOME, --bogus)
        const hit = assignmentHit(token, table);
        if (hit) return hit;
        if (ASSIGNMENT_RE.test(token)) continue; // atribuição não sensível: segue
        break; // comando executado pelo env: argumentos não são atribuições
      }
      continue;
    }

    // Prefixo(s) do comando: VAR=valor … cmd (para no 1º token não-atribuição,
    // o que também deixa `unset VAR` e argumentos comuns livres).
    for (const token of words) {
      const hit = assignmentHit(token, table);
      if (hit) return hit;
      if (!ASSIGNMENT_RE.test(token)) break;
    }
  }
  return null;
}

// Alias no molde do `decide` do senescal-lock.
export const decide = findSensitiveEnvAssignment;

export function matches(input, { rule } = {}) {
  if (input?.tool_name !== 'Bash') return false;
  const cmd = String(input.tool_input?.command || '');
  return findSensitiveEnvAssignment(cmd, rule?.sensitiveVars) !== null;
}

export function execute(input, { rule } = {}) {
  const cmd = String(input?.tool_input?.command || '');
  const hit = findSensitiveEnvAssignment(cmd, rule?.sensitiveVars);
  if (!hit) return null; // fail-open: sem atribuição sensível

  const reasonText = hit.reason.endsWith('.') ? hit.reason : `${hit.reason}.`;
  const fallback =
    `senescal: env var '${hit.var}' é sensível e não deve ser exportada em shell.` +
    (hit.reason ? ` ${reasonText}` : '');
  // Override do config com placeholders {var}/{reason} (molde positional-before-flags).
  const message = (rule?.message || fallback)
    .replaceAll('{var}', hit.var)
    .replaceAll('{reason}', hit.reason);
  return deny(message);
}
