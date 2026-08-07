/**
 * rules/persona-guard.mjs — Gate 0: bloqueia comandos sensíveis por persona.
 *
 * BLOQUEIA comandos sensíveis (sync done, agent sync finish/merge, gh pr merge)
 * quando a persona da sessão ≠ 'orquestrador'. Resolve a persona via registry
 * local (.prismanage/sessions.json), sem rede.
 *
 * Fail-open: sem session_id, sem registry, ou persona desconhecida → permite
 * (session-guard já avisou "desconhecido" no início).
 *
 * Roda ANTES dos gates dirty-tree/protected-branch — é verificação de
 * AUTORIDADE (independente do estado da árvore).
 *
 * ═══════════════════════════════════════════════════════════════════════════
 * PARA AGENTES — COMO SE PORTAR:
 * ═══════════════════════════════════════════════════════════════════════════
 *
 * ⚠️ Este hook bloqueia APENAS 3 comandos `prismanage` sensíveis (se persona ≠ orquestrador):
 *    - prismanage github sync done
 *    - prismanage agent sync finish
 *    - prismanage agent sync merge
 *
 * ✅ Todos os OUTROS comandos `prismanage` passam livremente por este hook:
 *    - prismanage github sync push
 *    - prismanage github sync pr
 *    - prismanage github sync start
 *    - prismanage github sync state
 *    - prismanage github check context / queue / playbook / etc.
 *    - prismanage github make issue
 *    - prismanage agent sync start
 *    - prismanage list
 *    - E todos os outros comandos prismanage não listados acima
 *
 * 💡 Se você recebeu deny deste hook:
 *    - Registre-se como orquestrador: `prismanage agent check persona orquestrador`
 *    - Ou peça ao orquestrador (humano ou agente principal) para executar o comando
 *    - Se você é um subagente (implementor, pr-reviewer): NÃO execute sync done —
 *      devolva o resultado ao orquestrador e deixe ele fazer o merge
 *
 * ✅ Fail-open: persona desconhecida/null → permite (session-guard já avisou no início)
 *
 * Ver cheatsheet completo: .claude/hooks/HOOKS-CHEATSHEET.md
 * ═══════════════════════════════════════════════════════════════════════════
 */

import { decideSensitiveCommand } from '../lib/sensitive-commands.mjs';
import { resolveSessionPersona } from '../conditions/session-identity.mjs';
import { deny } from '../actions/deny.mjs';

export const meta = {
  name: 'persona-guard',
  events: ['PreToolUse'],
  priority: 200, // roda primeiro
};

export function matches(input) {
  if (input.tool_name !== 'Bash') return false;
  const cmd = String(input.tool_input?.command || '');
  return decideSensitiveCommand(cmd) !== null;
}

export function execute(input) {
  const cmd = String(input.tool_input?.command || '');
  const hit = decideSensitiveCommand(cmd);
  if (!hit) return null;

  const sessionId = String(input.session_id || '');
  const persona = resolveSessionPersona(sessionId, String(input.cwd || ''));

  // Persona desconhecida/null → fail-open (session-guard já avisou)
  if (!persona || persona === hit.requiredPersona) return null;

  return deny(
    `prismanage: ação '${hit.command}' só para persona '${hit.requiredPersona}'. ` +
    `Sua persona: '${persona}'. (spec agent-comms AC-024) ` +
    `Peça ao orquestrador para executar, ou troque a persona da sessão.`
  );
}
