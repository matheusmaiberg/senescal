/**
 * github/sync/start.mjs — Converte DraftIssue em Issue real e inicia branch
 *
 * Comando: prismanage github sync start <substring-do-titulo>
 *
 * Fluxo:
 *   1. Encontra DraftIssue pelo título
 *   2. Cria Issue real no repo
 *   3. Adiciona issue ao projeto
 *   4. Move para "In Progress"
 *   5. Seta Type e Start Date
 *   6. Cria branch feat/<slug>
 */

import { execSync, spawnSync } from 'node:child_process';
import { writeFileSync, unlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import {
  requireToken,
  findDraftIssue,
  findIssueByNumber,
  moveToStatus,
  setDate,
  setType,
  inferType,
  slugify,
  runSync,
} from '../lib/graphql.mjs';

import { REPO_OWNER, PROJECT_NUMBER, STATUS_OPTIONS, START_DATE_FIELD_ID } from '../lib/config.mjs';

export default {
  name: 'github-sync-start',
  description: 'Converte DraftIssue em Issue real, cria branch e move para In Progress',
  when: ['manual'],
  supports_dry_run: true,

  async run(ctx) {
    const { log, paths, args } = ctx;
    const { dryRun } = args;

    const titleQuery = args.positional[0];
    if (!titleQuery) {
      return {
        ok: false,
        message: 'Argumento obrigatório: substring do título do draft issue',
        fix_hint: 'Uso: prismanage github sync start <substring-do-titulo>',
      };
    }

    // Verifica autenticação antes de qualquer operação
    try {
      requireToken();
    } catch (err) {
      return {
        ok: false,
        message: err.message,
        fix_hint: 'Execute: gh auth login',
      };
    }

    const repoRoot = paths.root;

    // 1. Encontrar draft issue
    log.info(`Buscando draft issue: "${titleQuery}"`);
    let draft;
    try {
      draft = findDraftIssue(titleQuery);
    } catch (err) {
      return { ok: false, message: err.message, fix_hint: 'Verifique o título no GitHub Projects' };
    }
    log.info(`Encontrado: "${draft.title}"`);

    const branchName = `feat/${slugify(draft.title)}`;
    const today = new Date().toISOString().split('T')[0];

    // Modo dry-run: descreve as ações sem executar
    if (dryRun) {
      log.warn('Modo --dry-run: nenhuma ação executada');
      return {
        ok: true,
        dry_run: true,
        message: `4 ações seriam executadas para "${draft.title}"`,
        details: [
          `Criar issue real: "${draft.title}"`,
          `Adicionar ao projeto #${PROJECT_NUMBER}`,
          `Mover para "In Progress", setar Type e Start Date (${today})`,
          `Criar branch: ${branchName}`,
        ],
      };
    }

    // 2. Criar issue real
    log.info('Criando issue real no repo...');
    const issueBody = draft.body || '(sem descrição)';
    const tmpFile = join(tmpdir(), `issue-body-${Date.now()}.md`);
    writeFileSync(tmpFile, issueBody, 'utf-8');

    let issueUrl;
    try {
      const result = spawnSync('gh', ['issue', 'create', '--title', draft.title, '--body-file', tmpFile], {
        cwd: repoRoot,
        encoding: 'utf-8',
        timeout: 30000,
      });
      if (result.status !== 0) {
        throw new Error(result.stderr?.trim() || 'gh issue create falhou');
      }
      issueUrl = result.stdout.trim();
    } finally {
      try { unlinkSync(tmpFile); } catch { /* ignorar */ }
    }

    const issueNumber = issueUrl.match(/\/issues\/(\d+)$/)?.[1];
    if (!issueNumber) {
      return { ok: false, message: `Falha ao criar issue. URL retornada: ${issueUrl}` };
    }
    log.info(`Issue #${issueNumber} criada: ${issueUrl}`);

    // 3. Adicionar ao projeto
    log.info('Adicionando ao projeto...');
    runSync(`gh project item-add ${PROJECT_NUMBER} --owner "${REPO_OWNER}" --url ${issueUrl}`, { cwd: repoRoot });

    // 4. Aguardar propagação GraphQL
    execSync('node -e "setTimeout(()=>process.exit(0), 2000)"', { stdio: 'ignore' });

    // 5. Buscar item no projeto e mover para In Progress
    log.info('Buscando item no projeto...');
    let issueData;
    try {
      issueData = findIssueByNumber(Number(issueNumber));
    } catch (err) {
      return { ok: false, message: `Issue criada mas não encontrada no projeto: ${err.message}`, fix_hint: 'Adicione manualmente ao projeto e mova para In Progress' };
    }

    log.info('Movendo para "In Progress"...');
    moveToStatus(issueData.itemId, STATUS_OPTIONS.in_progress);

    // 6. Setar Type
    const typeOptionId = inferType(draft.title);
    if (typeOptionId) {
      log.info('Preenchendo Type...');
      setType(issueData.itemId, typeOptionId);
    }

    // 7. Setar Start Date
    setDate(issueData.itemId, START_DATE_FIELD_ID, today);

    // 8. Criar ou fazer checkout da branch
    log.info(`Criando branch: ${branchName}`);
    try {
      runSync(`git checkout -b ${branchName}`, { cwd: repoRoot });
    } catch {
      log.warn(`Branch ${branchName} já existe, fazendo checkout`);
      runSync(`git checkout ${branchName}`, { cwd: repoRoot });
    }

    return {
      ok: true,
      message: `Task iniciada: #${issueNumber} — branch ${branchName}`,
      details: [
        `Issue: #${issueNumber} — ${issueUrl}`,
        `Branch: ${branchName}`,
        `Status: In Progress`,
        `Próximo: Implementar, commitar, depois rode: prismanage github sync pr <titulo>`,
      ],
    };
  },
};
