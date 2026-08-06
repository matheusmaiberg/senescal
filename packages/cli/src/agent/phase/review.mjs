/**
 * agent/phase/review.mjs — Fase 11: sinaliza que o PR está pronto para revisão.
 *
 * Comando: prismanage agent phase review
 *
 * Avança a fase de pr → review. A revisão real é delegada ao pr-reviewer (subagente)
 * que deve ser invocado separadamente pelo orquestrador.
 */

import { execSync } from 'node:child_process';
import { setSessionPhase, getSessionPhase, suggestNextCommand, getCurrentSessionId } from '../lib/phase-registry.mjs';

export default {
  name: 'agent-phase-review',
  description: 'Fase 11 — sinaliza PR pronto para revisão e avança de pr → review',
  when: ['manual'],

  async run() {
    const sessionId = getCurrentSessionId();
    const currentPhase = getSessionPhase(sessionId);

    if (currentPhase && currentPhase !== 'pr' && currentPhase !== 'review') {
      return {
        ok: false,
        message: `Fase atual (${currentPhase}) não é pr nem review`,
        details: [
          'Use `prismanage agent phase current` para verificar',
          'O review só pode ser executado após criar o PR',
        ],
        fix_hint: 'Crie o PR antes de solicitar review',
      };
    }

    // Verifica se há um PR aberto
    let prNumber;
    try {
      prNumber = execSync(`gh pr view --json number --jq .number 2>/dev/null || echo ""`, {
        encoding: 'utf-8',
        stdio: ['pipe', 'pipe', 'pipe'],
      }).trim();
    } catch (err) {
      prNumber = '';
    }

    if (!prNumber) {
      return {
        ok: false,
        message: 'Nenhum PR aberto encontrado',
        details: [
          'O review requer um PR aberto',
          'Crie o PR primeiro com `prismanage github sync pr`',
        ],
        fix_hint: 'Crie o PR antes de solicitar review',
      };
    }

    // Avança para a fase review
    setSessionPhase(sessionId, 'review');

    return {
      ok: true,
      message: `Fase review iniciada para PR #${prNumber}`,
      details: [
        `PR: #${prNumber}`,
        '',
        'Próximos passos:',
        '1. Orquestrador deve invocar pr-reviewer (subagente) para analisar o diff',
        '2. Se needs_fixes → aplique correções e volte para gates',
        '3. Se approve → prossiga para merge',
        '',
        `Próximo comando: ${suggestNextCommand('review')}`,
      ],
    };
  },
};
