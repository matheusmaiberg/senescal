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
 *   6. Cria branch <type>/issue-<N>
 */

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
  addItemToProject,
} from '../lib/github.mjs';
import { withRetry } from '../lib/mutations.mjs';

import { inferType, inferBranchPrefix } from '../lib/text.mjs';

import { STATUS_OPTIONS, START_DATE_FIELD_ID, REQUIRE_MILESTONE, TYPE_OPTIONS } from '../lib/config.mjs';
import { ghCli, git } from '../lib/sh.mjs';
import { getActiveMilestone, setIssueMilestone } from '../lib/milestones.mjs';
import { assertNonEmpty } from '../../lib/validation.mjs';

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
    const auth = requireToken();
    if (!auth.ok) {
      return {
        ok: false,
        message: auth.error,
        fix_hint: 'Execute: gh auth login',
      };
    }

    const repoRoot = paths.root;

    // Gate opt-in: REQUIRE_MILESTONE bloqueia se não houver milestone ativo
    if (REQUIRE_MILESTONE) {
      const active = getActiveMilestone();
      if (!active) {
        return {
          ok: false,
          message: 'REQUIRE_MILESTONE=true mas nenhum milestone ativo encontrado',
          fix_hint: 'Crie e ative um milestone: prismanage github sync milestone <nome>',
        };
      }
    }

    // 1. Encontrar draft issue
    log.info(`Buscando draft issue: "${titleQuery}"`);
    let draft;
    try {
      draft = findDraftIssue(titleQuery);
    } catch (err) {
      return { ok: false, message: err.message, fix_hint: 'Verifique o título no GitHub Projects' };
    }
    log.info(`Encontrado: "${draft.title}"`);

    const titleCheck = assertNonEmpty(draft.title, 'draft title');
    if (!titleCheck.ok) return { ok: false, message: titleCheck.message };

    const bodyCheck = assertNonEmpty(draft.body, 'draft body');
    if (!bodyCheck.ok) {
      return {
        ok: false,
        message: bodyCheck.message,
        fix_hint: 'Preencha a descrição do draft issue no GitHub Projects antes de iniciar',
      };
    }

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
          `Criar branch: <type>/issue-<N> (apos criar issue)`,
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
      issueUrl = ghCli(['issue', 'create', '--title', draft.title, '--body-file', tmpFile], { cwd: repoRoot });
    } finally {
      try { unlinkSync(tmpFile); } catch { /* ignorar */ }
    }

    const issueNumber = issueUrl.match(/\/issues\/(\d+)$/)?.[1];
    if (!issueNumber) {
      return { ok: false, message: `Falha ao criar issue. URL retornada: ${issueUrl}` };
    }
    log.info(`Issue #${issueNumber} criada: ${issueUrl}`);

    const branchPrefix = inferBranchPrefix(draft.title);
    const branchName = `${branchPrefix}/issue-${issueNumber}`;

    // 2b. Atribuir milestone ativo se existir
    const activeMilestone = getActiveMilestone();
    if (activeMilestone) {
      log.info(`Atribuindo milestone ativo #${activeMilestone.number} "${activeMilestone.title}"...`);
      try {
        setIssueMilestone(Number(issueNumber), activeMilestone.number);
      } catch (err) {
        log.warn(`Não foi possível atribuir milestone: ${err.message}`);
      }
    }

    // 3. Buscar node-id da issue para adicionar ao projeto via GraphQL
    log.info('Obtendo node-id da issue...');
    let issueNodeId;
    try {
      issueNodeId = JSON.parse(ghCli(['issue', 'view', String(issueNumber), '--json', 'id'], { cwd: repoRoot })).id;
    } catch (err) {
      log.warn(`Não foi possível obter node-id da issue: ${err.message}`);
    }

    // 4. Adicionar ao projeto
    log.info('Adicionando ao projeto...');
    let projectItemId;
    if (issueNodeId) {
      try {
        const addResult = await addItemToProject(issueNodeId);
        projectItemId = addResult.data?.itemId ?? null;
      } catch (err) {
        log.warn(`Não foi possível adicionar issue ao projeto: ${err.message}`);
      }
    }

    // 5. Buscar item no projeto com retry (aguarda propagação GraphQL)
    log.info('Buscando item no projeto...');
    let issueData;
    try {
      issueData = await withRetry(
        () => findIssueByNumber(Number(issueNumber)),
        {
          maxAttempts: 5,
          initialDelayMs: 1000,
          shouldRetry: (err) => err.message.includes('não encontrado'),
          onRetry: (n, ms) => log.warn(`Aguardando propagação GraphQL (tentativa ${n}, ${ms}ms)...`),
        },
      );
    } catch (err) {
      return { ok: false, message: `Issue criada mas não encontrada no projeto: ${err.message}`, fix_hint: 'Adicione manualmente ao projeto e mova para In Progress' };
    }

    const itemId = projectItemId ?? issueData.itemId;

    log.info('Movendo para "In Progress"...');
    await moveToStatus(itemId, STATUS_OPTIONS.in_progress);

    // 6. Setar Type (se o projeto tiver o campo configurado)
    if (Object.keys(TYPE_OPTIONS).length > 0) {
      const typeOptionId = inferType(draft.title, TYPE_OPTIONS);
      if (typeOptionId) {
        log.info('Preenchendo Type...');
        await setType(itemId, typeOptionId);
      }
    } else {
      log.info('Campo Type não configurado no GitHub Project — pulado');
    }

    // 7. Setar Start Date
    await setDate(itemId, START_DATE_FIELD_ID, today);

    // 8. Criar ou fazer checkout da branch <type>/issue-<N>
    log.info(`Criando branch: ${branchName}`);
    try {
      git(['checkout', '-b', branchName], { cwd: repoRoot });
    } catch {
      log.warn(`Branch ${branchName} já existe, fazendo checkout`);
      git(['checkout', branchName], { cwd: repoRoot });
    }

    const milestoneDetail = activeMilestone
      ? `Milestone: #${activeMilestone.number} "${activeMilestone.title}"`
      : null;

    return {
      ok: true,
      message: `Task iniciada: #${issueNumber} — branch ${branchName}`,
      // Campos estruturados (preservados pelo runner) — consumidores não devem
      // parsear `message`/`details` por regex. Ver workflow prismanage-task.mjs.
      issue_number: Number(issueNumber),
      issue_url: issueUrl,
      branch: branchName,
      details: [
        `Issue: #${issueNumber} — ${issueUrl}`,
        `Branch: ${branchName}`,
        `Status: In Progress`,
        milestoneDetail,
        `Próximo: Implementar, commitar, depois rode: prismanage github sync pr <titulo>`,
      ].filter(Boolean),
    };
  },
};
