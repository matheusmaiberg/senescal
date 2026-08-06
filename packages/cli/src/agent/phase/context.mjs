/**
 * agent/phase/context.mjs — Fase 2: gathering contexto da sessão.
 *
 * Comando: prismanage agent phase context
 *
 * Captura o output de `prismanage github check context` e salva no registry.
 * Avança a fase de discover → context.
 */

import { execSync } from 'node:child_process';
import { setSessionPhase, getSessionPhase, PHASES, suggestNextCommand, getCurrentSessionId } from '../lib/phase-registry.mjs';

export default {
  name: 'agent-phase-context',
  description: 'Fase 2 — gathering contexto (check context) e avança de discover → context',
  when: ['manual'],

  async run() {
    const sessionId = getCurrentSessionId();
    const currentPhase = getSessionPhase(sessionId);

    if (currentPhase && currentPhase !== 'discover' && currentPhase !== 'context') {
      return {
        ok: false,
        message: `Fase atual (${currentPhase}) não é discover nem context`,
        details: [
          'Use `prismanage agent phase current` para verificar',
          'O context só pode ser executado após discover',
        ],
        fix_hint: 'Complete a fase atual antes de voltar ao context',
      };
    }

    let contextOutput;
    try {
      contextOutput = execSync('prismanage github check context', {
        encoding: 'utf-8',
        stdio: ['pipe', 'pipe', 'pipe'],
      });
    } catch (err) {
      return {
        ok: false,
        message: 'Falha ao executar `prismanage github check context`',
        details: [err.stderr || err.message],
        fix_hint: 'Verifique se o comando funciona manualmente: prismanage github check context',
      };
    }

    setSessionPhase(sessionId, 'context');
    const idx = PHASES.indexOf('context');
    const total = PHASES.length;

    return {
      ok: true,
      message: `Contexto capturado. Fase: context (${idx + 1}/${total})`,
      details: [
        contextOutput.trim(),
        `Próximo comando sugerido: ${suggestNextCommand('context')}`,
      ],
    };
  },
};
