/**
 * github/sync/pr.mjs — Push da branch e abertura de PR
 *
 * Comando: prismanage github sync pr <substring-do-titulo>
 *
 * Fluxo:
 *   1. Encontra Issue pelo título
 *   2. Busca metadados da issue (body, labels, assignees)
 *   3. Push da branch atual
 *   4. Cria PR com body estruturado, labels e assignees
 *   5. Vincula PR ao projeto
 *   6. Move issue para "Review"
 */

import { writeFileSync, unlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import {
  requireToken,
  findIssue,
  findIssueWithMetadata,
  moveToStatus,
} from '../lib/github.mjs';

import { getCurrentBranch, sh } from '../lib/sh.mjs';

import { REPO_OWNER, PROJECT_NUMBER, STATUS_OPTIONS } from '../lib/config.mjs';
import { assertNonEmpty } from '../../lib/validation.mjs';

function buildPRBody(issue, meta) {
  const lines = [`Closes #${issue.number}`];
  if (meta.body?.trim()) {
    lines.push('', '## Contexto', '', meta.body.trim());
  }
  lines.push('', '## Checklist', '', '- [ ] Testes passando (CI)', '- [ ] Revisão de código feita');
  return lines.join('\n');
}

export default {
  name: 'github-sync-pr',
  description: 'Push da branch, cria PR e move issue para Review',
  when: ['manual'],
  supports_dry_run: true,

  async run(ctx) {
    const { log, paths, args } = ctx;
    const { dryRun } = args;

    const titleQuery = args.positional[0];
    if (!titleQuery) {
      return {
        ok: false,
        message: 'Argumento obrigatório: substring do título da issue',
        fix_hint: 'Uso: prismanage github sync pr <substring-do-titulo>',
      };
    }

    const auth = requireToken();
    if (!auth.ok) {
      return { ok: false, message: auth.error, fix_hint: 'Execute: gh auth login' };
    }

    const repoRoot = paths.root;

    // Encontrar issue
    log.info(`Buscando issue: "${titleQuery}"`);
    let issue;
    try {
      issue = findIssue(titleQuery);
    } catch (err) {
      return { ok: false, message: err.message, fix_hint: 'Verifique o título no GitHub Projects' };
    }
    log.info(`Encontrada: #${issue.number} — "${issue.title}"`);

    const titleCheck = assertNonEmpty(issue.title, 'issue title');
    if (!titleCheck.ok) return { ok: false, message: titleCheck.message };

    // Verificar branch
    const branch = getCurrentBranch(repoRoot);
    if (branch === 'master' || branch === 'main') {
      return {
        ok: false,
        message: `Você está na branch "${branch}". Faça checkout na branch da feature primeiro.`,
        fix_hint: `git checkout <branch-da-feature>`,
      };
    }

    // Buscar metadados da issue
    let meta = { body: '', labels: [], assignees: [] };
    try {
      meta = findIssueWithMetadata(issue.number);
    } catch {
      log.warn('Não foi possível buscar metadados da issue (body/labels/assignees serão omitidos)');
    }

    if (dryRun) {
      log.warn('Modo --dry-run: nenhuma ação executada');
      return {
        ok: true,
        dry_run: true,
        message: `3 ações seriam executadas para issue #${issue.number}`,
        details: [
          `Push da branch: ${branch}`,
          `Criar PR: "${issue.title}" → master${meta.labels.length ? ` [${meta.labels.join(', ')}]` : ''}`,
          `Mover para "Review" no projeto #${PROJECT_NUMBER}`,
        ],
      };
    }

    // Push
    log.info(`Push da branch: ${branch}`);
    sh('git', ['push', '-u', 'origin', branch], { cwd: repoRoot });

    // Criar PR com body via arquivo temporário (evita injection)
    log.info('Criando pull request...');
    const prBody = buildPRBody(issue, meta);
    const bodyFile = join(tmpdir(), `pr-body-${process.pid}.md`);
    writeFileSync(bodyFile, prBody, 'utf-8');

    const prArgs = ['pr', 'create', '--title', issue.title, '--body-file', bodyFile, '--base', 'master'];
    for (const label of meta.labels) prArgs.push('--label', label);
    for (const assignee of meta.assignees) prArgs.push('--assignee', assignee);
    if (meta.milestone) prArgs.push('--milestone', String(meta.milestone));

    let prUrl;
    try {
      prUrl = sh('gh', prArgs, { cwd: repoRoot, timeout: 30000 });
    } finally {
      try { unlinkSync(bodyFile); } catch { /* ignorar */ }
    }

    log.info(`PR criado: ${prUrl}`);

    // Vincular PR ao projeto
    log.info('Vinculando PR ao projeto...');
    try {
      sh('gh', ['project', 'item-add', String(PROJECT_NUMBER), '--owner', REPO_OWNER, '--url', prUrl], { cwd: repoRoot });
    } catch (err) {
      log.warn(`Não foi possível vincular PR ao projeto: ${err.message}`);
    }

    // Mover para Review (se o projeto tiver essa coluna configurada)
    if (STATUS_OPTIONS.review) {
      log.info('Movendo para "Review"...');
      moveToStatus(issue.itemId, STATUS_OPTIONS.review);
    } else {
      log.warn('Coluna "Review" nao configurada no GitHub Project — issue nao foi movida');
    }

    return {
      ok: true,
      message: `PR aberto para #${issue.number}`,
      details: [
        `PR: ${prUrl}`,
        `Labels: ${meta.labels.join(', ') || '(nenhum)'}`,
        `Assignees: ${meta.assignees.join(', ') || '(nenhum)'}`,
        `Status: ${STATUS_OPTIONS.review ? 'Review' : 'In Progress (Review nao configurado)'}`,
        `Próximo: Aguarde aprovação, depois rode: prismanage github sync done <titulo>`,
      ],
    };
  },
};
