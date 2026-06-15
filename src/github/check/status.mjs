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

import { REPO_OWNER, REPO_NAME } from '../lib/config.mjs';

export default {
  name: 'github-check-status',
  description: 'Verifica se o projeto GitHub Projects está acessível',
  severity: 'warn',
  when: ['manual'],

  async run(ctx) {
    const { log } = ctx;

    // Verificar autenticação
    let token;
    try {
      token = execSync('gh auth token', { encoding: 'utf-8', stdio: ['pipe', 'pipe', 'pipe'], timeout: 5000 }).trim();
    } catch {
      return {
        ok: false,
        message: 'Token GitHub não disponível',
        fix_hint: 'Execute: gh auth login',
        details: ['gh auth token falhou — CLI não autenticada'],
      };
    }

    if (!token) {
      return {
        ok: false,
        message: 'Token GitHub vazio',
        fix_hint: 'Execute: gh auth login',
      };
    }

    log.info('Buscando status do projeto...');

    let result;
    try {
      result = execSync(
        `gh project list --owner ${REPO_OWNER} --format json -q ".projects[] | select(.title==\\"${REPO_NAME}\\") | {number, title, closed}"`,
        { encoding: 'utf-8', timeout: 15000, stdio: ['pipe', 'pipe', 'pipe'] }
      ).trim();
    } catch (err) {
      return {
        ok: false,
        message: `Falha ao consultar projetos: ${err.message}`,
        fix_hint: 'Verifique permissões: gh auth refresh -s project',
      };
    }

    if (!result) {
      return {
        ok: false,
        message: `Projeto "${REPO_NAME}" não encontrado`,
        fix_hint: `Verifique o projeto em https://github.com/${REPO_OWNER}/projects (ou rode: gh auth refresh -s read:project)`,
        details: ['Nenhum projeto com esse título encontrado na conta'],
      };
    }

    let projectInfo;
    try {
      projectInfo = JSON.parse(result);
    } catch {
      // resultado pode ser texto puro, não JSON
      projectInfo = { raw: result };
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
