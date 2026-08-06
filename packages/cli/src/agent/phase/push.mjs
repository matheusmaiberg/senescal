/**
 * agent/phase/push.mjs — Fase 9: push para o remoto.
 *
 * Comando: prismanage agent phase push
 *
 * Executa `prismanage github sync push` para enviar as mudanças para o remoto.
 * Avança a fase de commit → push.
 */

import { execSync } from 'node:child_process';
import { setSessionPhase, getSessionPhase, suggestNextCommand, getCurrentSessionId } from '../lib/phase-registry.mjs';

export default {
  name: 'agent-phase-push',
  description: 'Fase 9 — push para o remoto (prismanage github sync push) e avança de commit → push',
  when: ['manual'],

  async run() {
    const sessionId = getCurrentSessionId();
    const currentPhase = getSessionPhase(sessionId);

    if (currentPhase && currentPhase !== 'commit' && currentPhase !== 'push') {
      return {
        ok: false,
        message: `Fase atual (${currentPhase}) não é commit nem push`,
        details: [
          'Use `prismanage agent phase current` para verificar',
          'O push só pode ser executado após commit',
        ],
        fix_hint: 'Complete o commit antes de fazer push',
      };
    }

    // Verifica se há commits locais para push
    let ahead;
    try {
      const output = execSync('git status -b --porcelain', {
        encoding: 'utf-8',
        stdio: ['pipe', 'pipe', 'pipe'],
      });
      const match = output.match(/## .+ \[(\d+) ahead/);
      ahead = match ? parseInt(match[1], 10) : 0;
    } catch (err) {
      return {
        ok: false,
        message: 'Erro ao verificar status do git',
        details: [err.message],
        fix_hint: 'Verifique se o repositório está acessível',
      };
    }

    if (ahead === 0) {
      return {
        ok: false,
        message: 'Nenhum commit local para push',
        details: [
          'A branch local está sincronizada com o remoto',
          'Não há commits ahead para enviar',
        ],
        fix_hint: 'Faça commit primeiro ou verifique se já fez push',
      };
    }

    let pushOutput;
    try {
      pushOutput = execSync('prismanage github sync push', {
        encoding: 'utf-8',
        stdio: ['pipe', 'pipe', 'pipe'],
      });
    } catch (err) {
      return {
        ok: false,
        message: 'Erro ao fazer push',
        details: [
          err.message,
          err.stderr?.toString() || '',
        ],
        fix_hint: 'Verifique credenciais e conexão com o remoto',
      };
    }

    // Avança para a fase push
    setSessionPhase(sessionId, 'push');

    return {
      ok: true,
      message: 'Push realizado com sucesso',
      details: [
        pushOutput.trim(),
        '',
        `Próximo comando: ${suggestNextCommand('push')}`,
      ],
    };
  },
};
