/**
 * rules/clear-hint.mjs — Sugere /clear após sync done bem-sucedido.
 *
 * Dispara após `prismanage github sync done` bem-sucedido (issue mergeada).
 * SÓ sugere se NÃO há trabalho pendente imediato (PRs abertos, branches ahead).
 *
 * Mensagem INFORMATIVA (não imperativa): "considere sugerir /clear se for nova issue".
 */

import { isPrismanageInvocation, responseIsError } from '../conditions/command-matches.mjs';
import { hasPendingWork } from '../conditions/work-pending.mjs';
import { NON_EXEC_FLAGS } from '../lib/sensitive-commands.mjs';
import { hint } from '../actions/hint.mjs';

export const meta = {
  name: 'clear-hint',
  events: ['PostToolUse'],
  priority: 50,
};

export function matches(input) {
  if (input.tool_name !== 'Bash') return false;
  const cmd = String(input.tool_input?.command || '');
  if (!isPrismanageInvocation(cmd, ['github', 'sync', 'done'], { excludeFlags: NON_EXEC_FLAGS })) return false;
  // Não sugere se o sync falhou
  if (responseIsError(input)) return false;
  return true;
}

export function execute(input, { rule }) {
  // Se há trabalho pendente, NÃO sugere /clear — o agente precisa continuar
  if (rule?.checkPendingWork !== false && hasPendingWork()) {
    return null;
  }

  return hint(
    'FRONTEIRA DE CONTEXTO: uma issue foi mergeada com sucesso e não há trabalho pendente imediato. ' +
    'Se o próximo passo é uma NOVA issue (diferente da atual), considere sugerir /clear ao usuário — ' +
    'o hook session-rehydrate re-injeta o estado atualizado. Se ainda há trabalho relacionado ' +
    '(outros PRs, branches, follow-ups), continue sem /clear.',
    'PostToolUse'
  );
}
