/**
 * github/check/status.mjs — Status do projeto GitHub Projects
 *
 * Comando: prismanage github check status
 *
 * Verifica se o projeto GitHub Projects está acessível e retorna
 * informações básicas (número, título).
 * Read-only — não modifica nada.
 */

import { requireToken } from '../lib/github.mjs';
import { ghCli } from '../lib/sh.mjs';
import { REPO_OWNER, REPO_NAME, repoConfigMissing } from '../lib/config.mjs';

/**
 * Guard PURO de config de repo. Devolve o resultado estruturado (ok:false) com
 * fix_hint apontando para .prismanage/config.json QUANDO owner/name faltam; ou
 * null para o run() seguir para o `gh project list`. Exportado só para teste.
 * @param {*} owner
 * @param {*} name
 * @returns {{ok:false,message:string,fix_hint:string,details:string[]}|null}
 */
export function repoConfigGuard(owner, name) {
  const missing = repoConfigMissing(owner, name);
  if (!missing) return null;
  return {
    ok: false,
    message: `Repositório não configurado: repo.${missing} vazio em .prismanage/config.json`,
    fix_hint: 'Preencha repo.owner e repo.name em .prismanage/config.json (rode: prismanage setup check github)',
    details: [
      `repo.${missing} está vazio — sem isso "gh project list --owner" falha por config, não por permissão`,
    ],
  };
}

export default {
  name: 'github-check-status',
  description: 'Verifica se o projeto GitHub Projects está acessível',
  severity: 'warn',
  when: ['manual'],
  supports_dry_run: false, // read-only — dry-run não se aplica

  async run(ctx) {
    const { log } = ctx;

    // Verificar autenticação
    const auth = requireToken();
    if (!auth.ok) {
      return {
        ok: false,
        message: auth.error,
        fix_hint: 'Execute: gh auth login',
        details: ['gh auth token falhou — CLI não autenticada'],
      };
    }

    const guard = repoConfigGuard(REPO_OWNER, REPO_NAME);
    if (guard) return guard;

    log.info('Buscando status do projeto...');

    let allProjects;
    try {
      const raw = ghCli(['project', 'list', '--owner', REPO_OWNER, '--format', 'json']);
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
        `Título: ${projectInfo.title ?? '?'}`,
        `Número: ${projectInfo.number ?? '?'}`,
        isClosed ? 'Status: FECHADO' : 'Status: aberto',
      ],
      fix_hint: isClosed ? 'Reabra o projeto no GitHub Projects' : null,
    };
  },
};
