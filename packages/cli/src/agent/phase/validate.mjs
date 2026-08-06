/**
 * agent/phase/validate.mjs — Fase 4: validar gates pré-implementação.
 *
 * Comando: prismanage agent phase validate
 *
 * Valida gates pré-implementação (playbook, gates da issue).
 * Avança a fase de create → validate.
 */

import { execSync } from 'node:child_process';
import { setSessionPhase, getSessionPhase, readSessions, PHASES, suggestNextCommand, getCurrentSessionId } from '../lib/phase-registry.mjs';

export default {
  name: 'agent-phase-validate',
  description: 'Fase 4 — validar gates pré-implementação (playbook) e avança de create → validate',
  when: ['manual'],

  async run() {
    const sessionId = getCurrentSessionId();
    const currentPhase = getSessionPhase(sessionId);

    if (currentPhase && currentPhase !== 'create' && currentPhase !== 'validate') {
      return {
        ok: false,
        message: `Fase atual (${currentPhase}) não é create nem validate`,
        details: [
          'Use `prismanage agent phase current` para verificar',
          'O validate só pode ser executado após create',
        ],
        fix_hint: 'Complete a fase create antes de validar',
      };
    }

    // Ler issueId do metadata da sessão
    const data = readSessions();
    const issueId = data.sessions[sessionId]?.metadata?.issueId;

    if (!issueId) {
      return {
        ok: false,
        message: 'Nenhuma issue vinculada à sessão',
        details: [
          'Crie uma issue primeiro:',
          '  prismanage github make issue --title "..." --body-file ...',
          'Depois vincule à sessão com: prismanage github sync start <N>',
        ],
        fix_hint: 'Complete a fase create (criar issue) antes de validar gates',
      };
    }

    // Defesa-em-profundidade: validar que issueId é um número inteiro
    if (!Number.isInteger(issueId)) {
      return {
        ok: false,
        message: `issueId inválido: ${issueId}`,
        details: ['Esperado: número inteiro', `Recebido: ${typeof issueId} = ${JSON.stringify(issueId)}`],
        fix_hint: 'Corrompido registry? Delete .prismanage/registry/sessions.json e recomece',
      };
    }

    let playbookOutput;
    try {
      playbookOutput = execSync(`prismanage github check playbook ${issueId}`, {
        encoding: 'utf-8',
        stdio: ['pipe', 'pipe', 'pipe'],
      });
    } catch (err) {
      // Diferenciar tipos de erro
      const stderr = err.stderr || '';
      const stdout = err.stdout || '';
      const errorMsg = stderr || stdout || err.message;

      // Se o erro for "issue not found" ou similar, tratar como erro de configuração
      if (errorMsg.includes('not found') || errorMsg.includes('does not exist')) {
        return {
          ok: false,
          message: `Issue #${issueId} não encontrada`,
          details: [errorMsg],
          fix_hint: 'Verifique se o issueId está correto no metadata da sessão',
        };
      }

      // Outros erros (auth, rede, etc.) — retornar erro com detalhes
      return {
        ok: false,
        message: `Falha ao validar playbook da issue #${issueId}`,
        details: [errorMsg],
        fix_hint: 'Verifique se o comando funciona manualmente: prismanage github check playbook ' + issueId,
      };
    }

    setSessionPhase(sessionId, 'validate');
    const idx = PHASES.indexOf('validate');
    const total = PHASES.length;

    return {
      ok: true,
      message: `Gates validados para issue #${issueId}. Fase: validate (${idx + 1}/${total})`,
      details: [
        playbookOutput.trim(),
        `Próximo comando sugerido: ${suggestNextCommand('validate')}`,
      ],
    };
  },
};
