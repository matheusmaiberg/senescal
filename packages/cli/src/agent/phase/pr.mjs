/**
 * agent/phase/pr.mjs — Fase 10: criar pull request.
 *
 * Comando: prismanage agent phase pr
 *
 * Executa `prismanage github sync pr` para criar PR da branch atual.
 * Avança a fase de push → pr.
 */

import { execSync } from 'node:child_process';
import { setSessionPhase, getSessionPhase, suggestNextCommand, getCurrentSessionId } from '../lib/phase-registry.mjs';

export default {
  name: 'agent-phase-pr',
  description: 'Fase 10 — criar pull request (prismanage github sync pr) e avança de push → pr',
  when: ['manual'],

  async run() {
    const sessionId = getCurrentSessionId();
    const currentPhase = getSessionPhase(sessionId);

    if (currentPhase && currentPhase !== 'push' && currentPhase !== 'pr') {
      return {
        ok: false,
        message: `Fase atual (${currentPhase}) não é push nem pr`,
        details: [
          'Use `prismanage agent phase current` para verificar',
          'O PR só pode ser criado após push',
        ],
        fix_hint: 'Complete o push antes de criar o PR',
      };
    }

    // Verifica se já existe um PR aberto para esta branch
    let branch;
    try {
      branch = execSync('git rev-parse --abbrev-ref HEAD', {
        encoding: 'utf-8',
        stdio: ['pipe', 'pipe', 'pipe'],
      }).trim();
    } catch (err) {
      return {
        ok: false,
        message: 'Erro ao obter branch atual',
        details: [err.message],
        fix_hint: 'Verifique se está em uma branch válida',
      };
    }

    let prCheck;
    try {
      prCheck = execSync(`gh pr view --json number --jq .number 2>/dev/null || echo ""`, {
        encoding: 'utf-8',
        stdio: ['pipe', 'pipe', 'pipe'],
      }).trim();
    } catch (err) {
      // gh pr view falha quando não há PR aberto — ok
      prCheck = '';
    }

    if (prCheck) {
      return {
        ok: false,
        message: `PR #${prCheck} já existe para esta branch`,
        details: [
          `Branch: ${branch}`,
          `PR: #${prCheck}`,
        ],
        fix_hint: 'Use `gh pr view` para ver o PR existente',
      };
    }

    let prOutput;
    try {
      prOutput = execSync(`prismanage github sync pr "${branch}"`, {
        encoding: 'utf-8',
        stdio: ['pipe', 'pipe', 'pipe'],
      });
    } catch (err) {
      return {
        ok: false,
        message: 'Erro ao criar PR',
        details: [
          err.message,
          err.stderr?.toString() || '',
        ],
        fix_hint: 'Verifique se a branch está pushed e se há issue vinculada',
      };
    }

    // Avança para a fase pr
    setSessionPhase(sessionId, 'pr');

    return {
      ok: true,
      message: 'PR criado com sucesso',
      details: [
        prOutput.trim(),
        '',
        `Próximo comando: ${suggestNextCommand('pr')}`,
      ],
    };
  },
};
