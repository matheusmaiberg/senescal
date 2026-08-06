/**
 * agent/phase/commit.mjs — Fase 8: commit das mudanças.
 *
 * Comando: prismanage agent phase commit
 *
 * Faz `git add` dos arquivos especificados + `git commit` com mensagem convencional.
 * Avança a fase de gates → commit.
 */

import { execSync } from 'node:child_process';
import { setSessionPhase, getSessionPhase, suggestNextCommand, getCurrentSessionId } from '../lib/phase-registry.mjs';

export default {
  name: 'agent-phase-commit',
  description: 'Fase 8 — valida mudanças e avança de gates → commit (agent executa git add/commit)',
  when: ['manual'],

  async run() {
    const sessionId = getCurrentSessionId();
    const currentPhase = getSessionPhase(sessionId);

    if (currentPhase && currentPhase !== 'gates' && currentPhase !== 'commit') {
      return {
        ok: false,
        message: `Fase atual (${currentPhase}) não é gates nem commit`,
        details: [
          'Use `prismanage agent phase current` para verificar',
          'O commit só pode ser executado após gates passar',
        ],
        fix_hint: 'Complete a fase gates antes de commitar',
      };
    }

    // Verifica se há mudanças para commitar
    let status;
    try {
      status = execSync('git status --porcelain', {
        encoding: 'utf-8',
        stdio: ['pipe', 'pipe', 'pipe'],
      });
    } catch (err) {
      return {
        ok: false,
        message: 'Erro ao verificar status do git',
        details: [err.message],
        fix_hint: 'Verifique se o repositório está acessível',
      };
    }

    if (!status.trim()) {
      return {
        ok: false,
        message: 'Nenhuma mudança para commitar',
        details: [
          'O working directory está limpo',
          'Não há arquivos modificados ou untracked',
        ],
        fix_hint: 'Faça mudanças ou verifique se já commitou',
      };
    }

    // Avança para a fase commit
    setSessionPhase(sessionId, 'commit');

    return {
      ok: true,
      message: 'Fase commit iniciada — mudanças detectadas',
      details: [
        'Mudanças detectadas:',
        status.trim(),
        '',
        'Próximos passos (execute no shell):',
        '1. git add <arquivos> (stage específico, nunca git add -A)',
        '2. git commit -m "tipo(escopo): descrição"',
        '',
        `Próximo comando: ${suggestNextCommand('commit')}`,
      ],
    };
  },
};
