/**
 * github/check/status.mjs — Status do projeto GitHub Projects
 *
 * Comando: prismanage github check status
 *
 * Verifica se o projeto GitHub Projects está acessível e retorna
 * informações básicas (número, título).
 * Read-only — não modifica nada.
 */

import { execSync } from 'node:child_process';
import { requireToken } from '../lib/graphql.mjs';
import { REPO_OWNER, REPO_NAME } from '../lib/config.mjs';

export default {
  name: 'github-check-status',
  description: 'Verifica se o projeto GitHub Projects está acessível',
  severity: 'warn',
  when: ['manual'],

  async run(ctx) {
    const { log } = ctx;

    // Verificar autenticação
    try {
      requireToken();
    } catch (err) {
      return {
        ok: false,
        message: err.message,
        fix_hint: 'Execute: gh auth login',
        details: ['gh auth token falhou — CLI não autenticada'],
      };
    }

    log.info('Buscando status do projeto...');

    let allProjects;
    try {
      const raw = execSync(`gh project list --owner ${REPO_OWNER} --format json`, {
        encoding: 'utf-8',
        stdio: ['pipe', 'pipe', 'pipe'],
        timeout: 15000,
      }).trim();
      allProjects = JSON.parse(raw).projects ?? [];
    } catch (err) {
      return {
        ok: false,
        message: `Falha ao consultar projetos: ${err.message}`,
        fix_hint: 'Verifique permissões: gh auth refresh -s project',
      };
    }

    const projectInfo = allProjects.find(p => p.title === REPO_NAME);

    if (!projectInfo) {
      return {
        ok: false,
        message: `Projeto "${REPO_NAME}" não encontrado`,
        fix_hint: `Verifique o projeto em https://github.com/${REPO_OWNER}/projects (ou rode: gh auth refresh -s read:project)`,
        details: ['Nenhum projeto com esse título encontrado na conta'],
      };
    }

    const isClosed = projectInfo.closed === true;

    return {
      ok: !isClosed,
      message: isClosed
        ? `Projeto #${projectInfo.number} está fechado`
        : `Projeto #${projectInfo.number || '?'} acessível`,
      details: [
        `Título: ${projectInfo.title ?? result}`,
        `Número: ${projectInfo.number ?? '?'}`,
        isClosed ? 'Status: FECHADO' : 'Status: aberto',
      ],
      fix_hint: isClosed ? 'Reabra o projeto no GitHub Projects' : null,
    };
  },
};
