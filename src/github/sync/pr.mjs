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

import { spawnSync } from 'node:child_process';
import { writeFileSync, unlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import {
  requireToken,
  findIssue,
  findIssueWithMetadata,
  moveToStatus,
  getCurrentBranch,
  runSync,
} from '../lib/graphql.mjs';

import { REPO_OWNER, PROJECT_NUMBER, STATUS_OPTIONS } from '../lib/config.mjs';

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

    try {
      requireToken();
    } catch (err) {
      return { ok: false, message: err.message, fix_hint: 'Execute: gh auth login' };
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
    runSync(`git push -u origin ${branch}`, { cwd: repoRoot });

    // Criar PR com body via arquivo temporário (evita injection)
    log.info('Criando pull request...');
    const prBody = buildPRBody(issue, meta);
    const bodyFile = join(tmpdir(), `pr-body-${process.pid}.md`);
    writeFileSync(bodyFile, prBody, 'utf-8');

    const prArgs = ['pr', 'create', '--title', issue.title, '--body-file', bodyFile, '--base', 'master'];
    for (const label of meta.labels) prArgs.push('--label', label);
    for (const assignee of meta.assignees) prArgs.push('--assignee', assignee);

    let prUrl;
    try {
      const result = spawnSync('gh', prArgs, {
        cwd: repoRoot,
        encoding: 'utf-8',
        stdio: ['pipe', 'pipe', 'pipe'],
        timeout: 30000,
      });
      if (result.status !== 0) {
        throw new Error(result.stderr?.trim() || 'gh pr create falhou');
      }
      prUrl = result.stdout.trim();
    } finally {
      try { unlinkSync(bodyFile); } catch { /* ignorar */ }
    }

    log.info(`PR criado: ${prUrl}`);

    // Vincular PR ao projeto
    log.info('Vinculando PR ao projeto...');
    try {
      runSync(`gh project item-add ${PROJECT_NUMBER} --owner "${REPO_OWNER}" --url ${prUrl}`, { cwd: repoRoot });
    } catch (err) {
      log.warn(`Não foi possível vincular PR ao projeto: ${err.message}`);
    }

    // Mover para Review
    log.info('Movendo para "Review"...');
    moveToStatus(issue.itemId, STATUS_OPTIONS.review);

    return {
      ok: true,
      message: `PR aberto para #${issue.number}`,
      details: [
        `PR: ${prUrl}`,
        `Labels: ${meta.labels.join(', ') || '(nenhum)'}`,
        `Assignees: ${meta.assignees.join(', ') || '(nenhum)'}`,
        `Status: Review`,
        `Próximo: Aguarde aprovação, depois rode: prismanage github sync done <titulo>`,
      ],
    };
  },
};
