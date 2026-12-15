/**
 * github/sync/pr.mjs — Push da branch e abertura de PR
 *
 * Comando: senescal github sync pr [substring-do-titulo]
 *
 * Fluxo:
 *   1. Resolve a Issue: pelo número da branch (<tipo>/issue-<N>-...) quando
 *      disponível — determinístico e independente do board — ou, na ausência
 *      de número, pela substring de título (comportamento legado).
 *   2. Busca metadados da issue (body, labels, assignees)
 *   3. Push da branch atual
 *   4. Cria PR com body estruturado, labels e assignees
 *   5. Vincula PR ao projeto
 *   6. Move issue para "Review"
 */

import { writeFileSync, unlinkSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import {
  requireToken,
  findIssue,
  findIssueWithMetadata,
  moveToStatus,
  addItemToProject,
} from '../lib/github.mjs';

import { getCurrentBranch, sh, execOnce, PUSH_TIMEOUT_MS } from '../lib/sh.mjs';
import { pushBranch } from '../lib/git-push.mjs';
import { createPullRequest } from '../lib/pr-create.mjs';

import { STATUS_OPTIONS, PROJECT_NUMBER } from '../lib/config.mjs';
import { assertNonEmpty } from '../../lib/validation.mjs';
import { resolveFeatureDir } from '#lib/specs';
import { getActiveMilestone, setMilestone } from '../lib/milestones.mjs';
import { parsePrNumber, parseTasksForPR, choosePRMilestone } from '../lib/sync-helpers.mjs';
import { buildSpecChecklist } from '../../lib/spec-to-pr.mjs';
import { parseIssueWorktreeName } from '../../agent/lib/worktree.mjs';

/**
 * Extrai o número da issue do nome da branch. Aceita os dois namings em uso:
 *   - novo (#327, `github sync start`): `i<N>[-slug]`, com ou sem prefixo
 *     `<tipo>/` — delega ao parser de nome de worktree (basename, via
 *     parseIssueWorktreeName, case-insensitive pela lowercased aqui);
 *   - legacy: `issue-<N>` puro como segmento `[/-]issue-<N>[-/_sufixo]`
 *     (ex.: `feat/issue-42-fix`, `agent/issue-42`, `issue-42` puro).
 * Retorna null se a branch não casar (ex.: `i18n-fix`, `idea-42`, `issue-x`,
 * `agent/42` — número cru sem marcador NÃO é issue).
 * Fonte de verdade da resolução de issue no sync pr — evita match por título.
 *
 * @param {string} branch
 * @returns {number|null}
 */
export function parseIssueNumberFromBranch(branch) {
  const s = String(branch ?? '').trim();
  if (!s) return null;
  const base = s.split('/').pop() ?? '';
  const fromWorktreeName = parseIssueWorktreeName(base.toLowerCase());
  if (fromWorktreeName !== null) return fromWorktreeName;
  const m = s.match(/[/-]issue-(\d+)(?:[-_]|$)/i) ?? s.match(/^issue-(\d+)(?:[-_]|$)/i);
  return m ? Number(m[1]) : null;
}

/**
 * A branch local já está sincronizada com o remoto (mesmo SHA)? Usada para
 * pular o push dentro de 'sync pr' quando 'sync push' já rodou antes — evita
 * o bug "ovo-galinha": um 2º 'git push' do mesmo commit, sem nada novo, que
 * em alguns remotos falha (branch protection, secret scanning etc.) e — sem
 * try/catch — derrubava o plugin inteiro como "Erro não mapeado".
 * @param {string} localSha — 'git rev-parse HEAD' (trimado)
 * @param {string} remoteSha — 1ª coluna de 'git ls-remote origin refs/heads/<branch>' ('' se branch não existe no remoto)
 * @returns {boolean}
 */
export function isBranchUpToDateWithRemote(localSha, remoteSha) {
  return Boolean(localSha) && localSha === remoteSha;
}

export function buildPRBody(issue, meta, tasksContent, opts = {}) {
  const { customBody, specChecklist } = opts;
  const lines = [`Closes #${issue.number}`];

  // CASO 6: --body-file preserva o body que o usuário preparou como corpo
  // principal. Sem --body-file, cai no body da issue (Contexto).
  if (customBody && customBody.trim()) {
    lines.push('', customBody.trim());
  } else if (meta.body?.trim()) {
    lines.push('', '## Contexto', '', meta.body.trim());
  }

  if (tasksContent) {
    const tasks = parseTasksForPR(tasksContent);
    if (tasks) {
      lines.push('', '## Tarefas', '', tasks);
    }
  }

  if (specChecklist) {
    lines.push('', specChecklist);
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

    const auth = requireToken();
    if (!auth.ok) {
      return { ok: false, message: auth.error, fix_hint: 'Execute: gh auth login' };
    }

    const repoRoot = paths.root;

    // Branch de integração (base do PR) vem do config; default 'master'.
    const integ = ctx.config?.agents?.integrationBranch ?? 'master';

    // Verificar branch primeiro — o número da issue na branch é a fonte de
    // verdade da resolução (evita casar a issue errada por substring de título).
    const branch = getCurrentBranch(repoRoot);
    if (branch === integ || branch === 'main') {
      return {
        ok: false,
        message: `Você está na branch "${branch}". Faça checkout na branch da feature primeiro.`,
        fix_hint: `git checkout <branch-da-feature>`,
      };
    }

    // Padrão do projeto: <tipo>/issue-<N>[-descrição] (mesmo regex de check/context.mjs)
    const branchIssueNumber = parseIssueNumberFromBranch(branch);

    const titleQuery = args.positional[0];
    if (!branchIssueNumber && !titleQuery) {
      return {
        ok: false,
        message: `Não foi possível identificar a issue: a branch "${branch}" não segue o padrão issue-<N> e nenhum título foi informado`,
        fix_hint: [
          `Renomeie a branch: git branch -m <tipo>/issue-<N>-<slug>`,
          `Ou informe o título: senescal github sync pr "<substring>"`,
        ].join(' | '),
      };
    }

    // Resolver a issue. Preferência: número da branch (determinístico, via REST,
    // independente do board). Fallback: substring de título (comportamento legado).
    let issue;
    let meta = { number: null, title: '', body: '', labels: [], assignees: [], milestone: null, itemId: null };

    if (branchIssueNumber) {
      log.info(`Resolvendo issue pelo número da branch: #${branchIssueNumber}`);
      try {
        meta = findIssueWithMetadata(branchIssueNumber, { includeProjectItem: true });
      } catch (err) {
        return {
          ok: false,
          message: `Não foi possível buscar a issue #${branchIssueNumber} (derivada da branch): ${err.message}`,
          fix_hint: 'Confirme que a issue existe no repositório',
        };
      }
      if (!meta.title) {
        return {
          ok: false,
          message: `Issue #${branchIssueNumber} (da branch) não encontrada ou sem título`,
          fix_hint: 'Verifique o número da issue no nome da branch',
        };
      }
      // Guarda de consistência: se o usuário também passou um título, ele tem
      // que casar com a issue da branch — senão é sinal de confusão de issue.
      if (titleQuery && !meta.title.toLowerCase().includes(titleQuery.toLowerCase())) {
        return {
          ok: false,
          message: `Inconsistência: a branch aponta para #${branchIssueNumber} ("${meta.title}"), mas o título informado "${titleQuery}" não casa`,
          fix_hint: 'Para usar a issue da branch, rode sem argumento: senescal github sync pr',
        };
      }
      issue = { number: meta.number, title: meta.title, itemId: meta.itemId };
    } else {
      log.info(`Buscando issue por título: "${titleQuery}"`);
      try {
        issue = findIssue(titleQuery);
      } catch (err) {
        return { ok: false, message: err.message, fix_hint: 'Verifique o título no GitHub Projects' };
      }
      try {
        meta = findIssueWithMetadata(issue.number, { includeProjectItem: true });
      } catch {
        log.warn('Não foi possível buscar metadados da issue (body/labels/assignees/milestone serão omitidos)');
        meta = { number: issue.number, title: issue.title, body: '', labels: [], assignees: [], milestone: null, itemId: issue.itemId };
      }
    }

    const titleCheck = assertNonEmpty(issue.title, 'issue title');
    if (!titleCheck.ok) return { ok: false, message: titleCheck.message };
    log.info(`Issue alvo: #${issue.number} — "${issue.title}"`);

    // Resolver feature a partir da branch para ler tasks.md e gerar checklist
    let tasksContent = '';
    let specChecklist = null;
    try {
      const featureDir = resolveFeatureDir(ctx, { branch, issueNumber: issue.number });
      if (featureDir) {
        const tasksPath = join(featureDir, 'tasks.md');
        tasksContent = readFileSync(tasksPath, 'utf8');
        log.info(`tasks.md encontrado: ${tasksPath}`);
        specChecklist = buildSpecChecklist(featureDir);
      }
    } catch {
      /* best-effort: sem tasks.md continua com body padrão */
    }

    // CASO 6: --body-file preserva o body que o usuário preparou (prepend Closes #N + tasks)
    const bodyFileFlag = args.flags['body-file'];
    let customBody = '';
    if (bodyFileFlag) {
      try {
        customBody = readFileSync(bodyFileFlag, 'utf8');
        log.info(`Body custom lido de --body-file: ${bodyFileFlag}`);
      } catch (err) {
        return { ok: false, message: `Não foi possível ler --body-file "${bodyFileFlag}": ${err.message}`, fix_hint: 'Confira o caminho do arquivo de body' };
      }
    }

    if (dryRun) {
      log.warn('Modo --dry-run: nenhuma ação executada');
      return {
        ok: true,
        dry_run: true,
        message: `3 ações seriam executadas para issue #${issue.number}`,
        details: [
          `Push da branch: ${branch}`,
          `Criar PR: "${issue.title}" → ${integ}${meta.labels.length ? ` [${meta.labels.join(', ')}]` : ''}`,
          customBody ? `Body: custom (--body-file ${bodyFileFlag})` : 'Body: padrão (issue)',
          specChecklist ? 'Checklist da spec será incluído' : 'Checklist da spec não disponível',
          `Mover para "Review" no projeto #${PROJECT_NUMBER}`,
        ],
      };
    }

    // Push — idempotente: se a branch já está sincronizada com o remoto (ex.:
    // 'sync push' rodou antes desta chamada, fluxo comum do orquestrador) pula
    // o push redundante em vez de arriscar uma falha espúria no 2º 'git push'
    // do mesmo commit (bug "ovo-galinha" observado em repo consumidor: push
    // OK em 'sync push', 2ª tentativa dentro de 'sync pr' falhava sem try/catch
    // e derrubava o plugin inteiro como "Erro não mapeado").
    const localSha = sh('git', ['rev-parse', 'HEAD'], { cwd: repoRoot });
    const remoteRef = sh('git', ['ls-remote', 'origin', `refs/heads/${branch}`], { cwd: repoRoot });
    const remoteSha = remoteRef ? remoteRef.split(/\s+/)[0] : '';

    if (isBranchUpToDateWithRemote(localSha, remoteSha)) {
      log.info(`Branch '${branch}' já sincronizada com o remoto — pulando push redundante`);
    } else {
      log.info(`Push da branch: ${branch}`);
      const pushed = pushBranch({ branch, cwd: repoRoot, timeout: PUSH_TIMEOUT_MS }, { exec: execOnce });
      if (!pushed.ok) {
        return {
          ok: false,
          message: pushed.message,
          fix_hint: pushed.fixHint ??
            'Rode "senescal github sync push" pra diagnosticar isoladamente, ou verifique branch protection/permissões no remoto',
        };
      }
    }

    // Criar PR com body via arquivo temporário (evita injection)
    log.info('Criando pull request...');
    const prBody = buildPRBody(issue, meta, tasksContent, { customBody, specChecklist });
    const bodyFile = join(tmpdir(), `pr-body-${process.pid}.md`);
    writeFileSync(bodyFile, prBody, 'utf-8');

    const prArgs = ['pr', 'create', '--title', issue.title, '--body-file', bodyFile, '--base', integ];
    for (const label of meta.labels) prArgs.push('--label', label);
    for (const assignee of meta.assignees) prArgs.push('--assignee', assignee);
    // Milestone é aplicado após a criação (gh pr create não aceita --milestone de forma confiável)

    let prUrl;
    try {
      // Retry transiente (5xx/corpo vazio) SEM duplicar: reusa o PR da mesma head se já nasceu.
      prUrl = createPullRequest({ prArgs, branch, cwd: repoRoot });
    } finally {
      try { unlinkSync(bodyFile); } catch { /* ignorar */ }
    }

    let prNumber;
    try {
      prNumber = parsePrNumber(prUrl);
    } catch (err) {
      return { ok: false, message: `PR criado mas número não pôde ser extraído da URL: ${err.message}`, fix_hint: `URL retornada: ${prUrl}` };
    }
    log.info(`PR criado: ${prUrl}`);

    // Aplicar milestone no PR: prioriza o milestone da ISSUE resolvida; só cai
    // no ativo do contexto se a issue não tiver um (CASO 2). Via REST PATCH
    // issues/<n> (PR = issue p/ milestone) — evita gh pr edit --milestone, que
    // aciona GraphQL de Projects classic deprecado (CASO 3).
    const milestoneToApply = choosePRMilestone(meta.milestone, getActiveMilestone());
    if (milestoneToApply) {
      log.info(`Aplicando milestone "${milestoneToApply.title}" (#${milestoneToApply.number}) no PR...`);
      try {
        setMilestone(prNumber, milestoneToApply.number);
      } catch (err) {
        log.warn(`Não foi possível aplicar milestone no PR: ${err.message}`);
      }
    }

    // Vincular PR ao projeto
    log.info('Vinculando PR ao projeto...');
    try {
      const prNodeId = JSON.parse(sh('gh', ['pr', 'view', String(prNumber), '--json', 'id'], { cwd: repoRoot })).id;
      await addItemToProject(prNodeId);
    } catch (err) {
      log.warn(`Não foi possível vincular PR ao projeto: ${err.message}`);
    }

    // Mover para Review (se o projeto tiver essa coluna configurada)
    const reviewOptionId = STATUS_OPTIONS.review ?? STATUS_OPTIONS.in_progress;
    const itemId = meta.itemId ?? issue.itemId;
    if (reviewOptionId && itemId) {
      log.info('Movendo para "Review"...');
      await moveToStatus(itemId, reviewOptionId);
    } else {
      log.warn('Coluna "Review" ou "In Progress" nao configurada, ou itemId nao encontrado — issue nao foi movida');
    }

    return {
      ok: true,
      message: `PR aberto para #${issue.number}`,
      // Campos estruturados (preservados pelo runner) — consumidores não devem
      // parsear `message`/`details` por regex. Ver workflow senescal-task.mjs.
      pr_number: Number(prNumber),
      pr_url: prUrl,
      issue_number: Number(issue.number),
      details: [
        `PR: ${prUrl}`,
        `Labels: ${meta.labels.join(', ') || '(nenhum)'}`,
        `Assignees: ${meta.assignees.join(', ') || '(nenhum)'}`,
        `Status: ${STATUS_OPTIONS.review ? 'Review' : 'In Progress (Review nao configurado)'}`,
        `Próximo: Aguarde aprovação, depois rode: senescal github sync done <titulo>`,
      ],
    };
  },
};
