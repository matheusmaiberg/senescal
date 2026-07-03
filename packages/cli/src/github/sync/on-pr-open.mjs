/**
 * github/sync/on-pr-open — Sincroniza projeto quando um PR é aberto no GitHub.
 *
 * Comando: prismanage github sync on-pr-open <pr-number>
 *
 * Usado pelo workflow gh-pr-sync.yml (GitHub Actions).
 * Não precisa de git local — opera via gh CLI + GraphQL.
 *
 * Fluxo:
 *   1. Busca PR pelo número (body, url)
 *   2. Extrai issue linkada (Closes #N / Fixes #N / Resolves #N)
 *   3. Adiciona PR ao projeto
 *   4. Encontra item da issue no projeto → move para "Review"
 */

import {
  requireToken,
  ensureProjectItemForIssue,
  moveToStatus,
} from '../lib/github.mjs';
import { REPO_OWNER, PROJECT_NUMBER, STATUS_OPTIONS } from '../lib/config.mjs';
import { ghCli } from '../lib/sh.mjs';

function extractLinkedIssue(body = '') {
  const m = body.match(/(?:closes|fixes|resolves)\s+#(\d+)/i);
  return m ? Number(m[1]) : null;
}

export default {
  name: 'github-sync-on-pr-open',
  description: 'Sincroniza projeto quando PR é aberto — adiciona ao projeto e move issue para Review',
  when: ['ci'],
  supports_dry_run: true,

  async run(ctx) {
    const { log, paths, args } = ctx;
    const { dryRun } = args;

    const prNumber = Number(args.positional[0]);
    if (!prNumber) {
      return {
        ok: false,
        message: 'Argumento obrigatório: número do PR',
        fix_hint: 'Uso: prismanage github sync on-pr-open <pr-number>',
      };
    }

    const auth = requireToken();
    if (!auth.ok) {
      return { ok: false, message: auth.error, fix_hint: 'gh auth login' };
    }

    // 1. Buscar PR
    log.info(`Buscando PR #${prNumber}...`);
    let pr;
    try {
      pr = JSON.parse(ghCli(['pr', 'view', String(prNumber), '--json', 'number,url,body,title']));
    } catch (err) {
      return { ok: false, message: `PR #${prNumber} não encontrado: ${err.message}` };
    }

    const issueNumber = extractLinkedIssue(pr.body);
    log.info(`PR: "${pr.title}" | Issue linkada: ${issueNumber ? `#${issueNumber}` : 'nenhuma'}`);

    if (dryRun) {
      return {
        ok: true,
        dry_run: true,
        message: `[dry-run] PR #${prNumber}`,
        details: [
          `Adicionar PR ao projeto #${PROJECT_NUMBER}`,
          issueNumber ? `Mover issue #${issueNumber} → Review` : 'Sem issue linkada (Closes #N não encontrado)',
        ],
      };
    }

    const steps = [];

    // 2. Adicionar PR ao projeto
    try {
      ghCli(['project', 'item-add', String(PROJECT_NUMBER), '--owner', REPO_OWNER, '--url', pr.url]);
      steps.push(`PR #${prNumber} adicionado ao projeto`);
    } catch (err) {
      log.warn(`Não foi possível adicionar PR ao projeto: ${err.message}`);
      steps.push(`⚠ PR #${prNumber} não adicionado ao projeto`);
    }

    // 3. Mover issue para Review
    if (!issueNumber) {
      steps.push('Sem issue linkada — nenhuma movimentação de status');
      return { ok: true, message: `PR #${prNumber} processado`, details: steps };
    }

    let issueData;
    try {
      // ensureProjectItemForIssue usa o caminho reverso (1 query) em vez de paginar
      // o board inteiro. Se a issue não estiver no board, adiciona via mutation.
      issueData = await ensureProjectItemForIssue(issueNumber);
    } catch (err) {
      log.warn(`Issue #${issueNumber} não encontrada no projeto: ${err.message}`);
      steps.push(`⚠ Issue #${issueNumber} não encontrada no projeto`);
      return { ok: true, message: `PR #${prNumber} processado (issue não movida)`, details: steps };
    }

    const reviewOptionId = STATUS_OPTIONS.review ?? STATUS_OPTIONS.in_progress;
    if (reviewOptionId) {
      try {
        await moveToStatus(issueData.itemId, reviewOptionId);
        steps.push(`Issue #${issueNumber} → Review`);
      } catch (err) {
        log.warn(`Não foi possível mover issue: ${err.message}`);
        steps.push(`⚠ Issue #${issueNumber} não movida`);
      }
    } else {
      steps.push(`⚠ Coluna "Review" ou "In Progress" não configurada no GitHub Project — issue #${issueNumber} não movida`);
    }

    return {
      ok: true,
      message: `PR #${prNumber} sincronizado`,
      details: steps,
    };
  },
};
