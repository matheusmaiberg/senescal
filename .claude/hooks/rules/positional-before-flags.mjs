/**
 * rules/positional-before-flags.mjs — Número logo após flag booleana conhecida.
 *
 * Bloqueia invocações do senescal onde um número vem logo após uma flag
 * booleana conhecida (`senescal github sync done --admin 203`): uma flag
 * booleana NÃO registrada no parser engole o próximo token como valor, e o
 * comando agiria sobre o alvo errado silenciosamente. O deny ensina a forma
 * correta (posicional antes da flag) antes de qualquer execução.
 *
 * Fail-open total: sem invocação senescal reconhecida ou sem match → null.
 * Nenhum spawn/rede — detecção pura sobre o tokenizador compartilhado
 * (literais entre aspas são mascarados, logo `echo '--admin 203'` não casa).
 *
 * ═══════════════════════════════════════════════════════════════════════════
 * PARA AGENTES — COMO SE PORTAR:
 * ═══════════════════════════════════════════════════════════════════════════
 *
 * ❌ Este hook bloqueia APENAS número imediatamente após flag booleana:
 *    - senescal github sync done --admin 203   → negado
 *
 * ✅ Forma correta (posicional antes da flag):
 *    - senescal github sync done 203 --admin   → permitido
 *    - senescal github sync done --dry-run     → permitido (sem número)
 *    - senescal github sync done --limit 203   → permitido (--limit é numérica legítima)
 *    - senescal github sync done --admin=203   → permitido (forma = não casa)
 *
 * 💡 Se recebeu deny: mova o número para antes da flag.
 * Ver cheatsheet completo: .claude/hooks/HOOKS-CHEATSHEET.md
 * ═══════════════════════════════════════════════════════════════════════════
 */

import { parseCommand, senescalTokens } from '../lib/command-verbs.mjs';
import { deny } from '../actions/deny.mjs';

export const meta = {
  name: 'positional-before-flags',
  events: ['PreToolUse'],
  priority: 140, // acima do senescal-lock (100): deny mais específico vence
};

/**
 * Default espelhando BOOLEAN_FLAGS de packages/cli/src/lib/args.mjs
 * (conferido na implementação da #405 — fonte única do parser; hooks rodam
 * standalone sem node_modules, então a lista mora aqui e no config.json).
 * `--create`/`--delete` NÃO entram: em args.mjs `create` tem aridade variável
 * e está explicitamente fora do set. Flags numéricas legítimas (--limit,
 * --days, --page, --cycle, --timeout) ficam fora por construção: nelas o
 * pareamento flag→número é o uso correto.
 */
export const DEFAULT_BOOLEAN_FLAGS = Object.freeze([
  '--admin',
  '--agent-format',
  '--all',
  '--append',
  '--apply',
  '--check',
  '--closes',
  '--dry-run',
  '--for-agent',
  '--force',
  '--here',
  '--json',
  '--list',
  '--local',
  '--no-activate',
  '--no-cleanup',
  '--no-close',
  '--no-env',
  '--no-node-modules',
  '--no-sync',
  '--overwrite',
  '--preserve-existing',
  '--skip-protection',
  '--verbose',
  '--vscode',
]);

function normalizeBooleanFlag(flag) {
  return String(flag ?? '').trim().replace(/^--/, '').split('=')[0];
}

function resolveBooleanFlags(rule) {
  const list = Array.isArray(rule?.booleanFlags) ? rule.booleanFlags : DEFAULT_BOOLEAN_FLAGS;
  return new Set(list.map(normalizeBooleanFlag).filter(Boolean));
}

/**
 * Decisão pura: devolve { flag, value } do 1º número colado após flag
 * booleana conhecida numa invocação senescal, ou null se permite.
 *
 * Só segmentos com senescalTokens(seg) !== null contam (senescal,
 * node …/senescal.mjs, pnpm exec/dlx senescal — fonte única em
 * lib/command-verbs.mjs, mesmo molde de issue-state-check). Tokens com `=`
 * (`--flag=valor`) nunca casam: não são iguais à flag nua.
 *
 * @param {string} cmd
 * @param {string[]} [booleanFlags] — forma longa `--nome` (ou nome nu)
 * @returns {{ flag: string, value: string } | null}
 */
export function findPositionalAfterBooleanFlag(cmd, booleanFlags) {
  const flags = new Set(
    (Array.isArray(booleanFlags) ? booleanFlags : DEFAULT_BOOLEAN_FLAGS)
      .map(normalizeBooleanFlag)
      .filter(Boolean),
  );
  for (const seg of parseCommand(cmd)) {
    const tokens = senescalTokens(seg);
    if (tokens === null) continue;
    for (let i = 0; i < tokens.length - 1; i++) {
      const token = tokens[i];
      if (!token.startsWith('--') || token.includes('=')) continue;
      if (!flags.has(token.slice(2))) continue;
      const value = tokens[i + 1];
      if (/^\d+$/.test(value)) return { flag: token, value };
    }
  }
  return null;
}

// Alias no molde do `decide` do senescal-lock.
export const decide = findPositionalAfterBooleanFlag;

export function matches(input, { rule } = {}) {
  if (input?.tool_name !== 'Bash') return false;
  const cmd = String(input.tool_input?.command || '');
  return findPositionalAfterBooleanFlag(cmd, [...resolveBooleanFlags(rule)]) !== null;
}

export function execute(input, { rule } = {}) {
  const cmd = String(input?.tool_input?.command || '');
  const hit = findPositionalAfterBooleanFlag(cmd, [...resolveBooleanFlags(rule)]);
  if (!hit) return null; // fail-open: sem invocação senescal ou sem match

  const fallback =
    `senescal: número '${hit.value}' após flag booleana '${hit.flag}' será engolido pelo parser. ` +
    `Use: senescal ... ${hit.value} ${hit.flag} (posicional antes da flag).`;
  const message = (rule?.message || fallback)
    .replaceAll('{flag}', hit.flag)
    .replaceAll('{value}', hit.value);
  return deny(message);
}
