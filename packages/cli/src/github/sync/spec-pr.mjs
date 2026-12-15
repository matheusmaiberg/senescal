/**
 * github/sync/spec-pr.mjs — PR de spec (docs/especificacoes/<feature>/) sem issue dona
 *
 * Comando: senescal github sync spec-pr <feature>
 *
 * Diferente do sync pr (1 issue = 1 PR), o fluxo de spec NÃO produz issue
 * dona: `docs make spec` + `milestone-from-spec` criam a spec + milestone +
 * sub-issues, e o PR que leva a spec ao master não "resolve" nenhuma issue
 * individual (as issues são as que a spec GEROU). Este plugin cria o PR a
 * partir da pasta da spec sem exigir issue e sem mover o board.
 *
 * Fluxo:
 *   1. Resolve a feature dir (por nome posicional, ou pela branch)
 *   2. Título do PR <- frontmatter `title` do prd.md
 *   3. Body <- tasks.md (parseTasksForPR)
 *   4. Milestone <- status.md(issue) ?? ativo (choosePRMilestone)
 *   5. Push da branch
 *   6. Cria PR (sem Closes #N), vincula ao projeto, seta milestone (REST)
 *   7. NÃO resolve issue dona, NÃO move board
 */

import { writeFileSync, unlinkSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, basename } from 'node:path';

import { requireToken, addItemToProject, findIssueWithMetadata } from '../lib/github.mjs';
import { getCurrentBranch, sh, PUSH_TIMEOUT_MS } from '../lib/sh.mjs';
import { createPullRequest } from '../lib/pr-create.mjs';
import { resolveFeatureDir, parseFrontmatter } from '#lib/specs';
import { getActiveMilestone, setMilestone } from '../lib/milestones.mjs';
import { parsePrNumber, parseTasksForPR, choosePRMilestone } from '../lib/sync-helpers.mjs';

/**
 * Monta o body do PR de spec: cabeçalho da spec + resumo + tasks + checklist.
 * Diferente do buildPRBody (issue), NÃO inclui `Closes #N` — a spec não
 * resolve issue individual.
 *
 * @param {string} featureName
 * @param {Record<string, string>} prdFm — frontmatter do prd.md
 * @param {string} tasksContent — conteúdo do tasks.md
 * @returns {string}
 */
export function buildPRBodyFromSpec(featureName, prdFm, tasksContent) {
  const lines = [`Spec: docs/especificacoes/${featureName}/prd.md`];

  if (prdFm.title) {
    lines.push('', '## Resumo', '', prdFm.title);
  }

  if (tasksContent) {
    const tasks = parseTasksForPR(tasksContent);
    if (tasks) {
      lines.push('', '## Tarefas', '', tasks);
    }
  }

  lines.push('', '## Checklist', '', '- [ ] Testes passando (CI)', '- [ ] Revisão de código feita');
  return lines.join('\n');
}

export default {
  name: 'github-sync-spec-pr',
  description: 'PR de spec (docs/especificacoes/<feature>/) sem issue dona; não move board',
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
    const integ = ctx.config?.agents?.integrationBranch ?? 'master';
    const branch = getCurrentBranch(repoRoot);

    if (branch === integ || branch === 'main') {
      return {
        ok: false,
        message: `Você está na branch "${branch}". Faça checkout na branch da feature primeiro.`,
        fix_hint: `git checkout <branch-da-feature>`,
      };
    }

    const featureName = args.positional[0] ?? null;

    // 1. Resolver a feature dir: por nome (posicional) ou pela branch.
    const featureDir = resolveFeatureDir(ctx, { featureName, branch });
    if (!featureDir) {
      return {
        ok: false,
        message: `Spec não encontrada para feature "${featureName ?? branch}".`,
        fix_hint: [
          `Crie com: senescal docs make spec <feature>`,
          `Ou passe o nome: senescal github sync spec-pr <feature>`,
        ].join(' | '),
      };
    }
    // Nome real da feature = basename do dir resolvido. resolveFeatureDir pode
    // ter casado por frontmatter branch/feature, então o featureName passado
    // nem sempre é o basename — usar o basename garante que o path "Spec:" no
    // body do PR aponte pra pasta que existe de fato.
    const resolvedName = basename(featureDir);
    log.info(`Spec: ${featureDir}`);

    // 2. Título do PR <- frontmatter title do prd.md
    let prdFm = {};
    let prTitle = null;
    try {
      prdFm = parseFrontmatter(readFileSync(join(featureDir, 'prd.md'), 'utf8'));
      prTitle = prdFm.title || null;
    } catch {
      /* sem prd.md — título cai no fallback abaixo */
    }
    if (!prTitle) {
      prTitle = `${resolvedName} — spec`;
      log.warn(`prd.md sem frontmatter title; usando fallback: "${prTitle}"`);
    }

    // 3. Body <- tasks.md
    let tasksContent = '';
    try {
      tasksContent = readFileSync(join(featureDir, 'tasks.md'), 'utf8');
    } catch {
      /* best-effort: sem tasks.md continua com body mínimo */
    }

    // 4. Milestone <- status.md(issue) ?? ativo. A spec pode ter uma issue
    //    "dona" opcional no frontmatter do status.md; se houver, herda o
    //    milestone dela. Senão, cai no ativo do contexto.
    let metaMilestone = null;
    try {
      const statusFm = parseFrontmatter(readFileSync(join(featureDir, 'status.md'), 'utf8'));
      if (statusFm.issue) {
        try {
          metaMilestone = findIssueWithMetadata(Number(statusFm.issue)).milestone;
        } catch {
          /* issue da spec ainda não existe — segue sem milestone dela */
        }
      }
    } catch {
      /* sem status.md */
    }
    const milestoneToApply = choosePRMilestone(metaMilestone, getActiveMilestone());

    const prBody = buildPRBodyFromSpec(resolvedName, prdFm, tasksContent);

    if (dryRun) {
      log.warn('Modo --dry-run: nenhuma ação executada');
      return {
        ok: true,
        dry_run: true,
        message: `PR de spec seria criado: "${prTitle}"`,
        details: [
          `Spec: ${featureDir}`,
          `Push da branch: ${branch}`,
          `Criar PR: "${prTitle}" → ${integ}`,
          `Milestone: ${milestoneToApply ? `${milestoneToApply.title} (#${milestoneToApply.number})` : '(nenhum)'}`,
          `Board: não movido (PR de spec não tem issue dona)`,
        ],
      };
    }

    // 5. Push
    log.info(`Push da branch: ${branch}`);
    sh('git', ['push', '-u', 'origin', branch], { cwd: repoRoot, timeout: PUSH_TIMEOUT_MS });

    // 6. Criar PR (sem Closes #N)
    log.info('Criando pull request de spec...');
    const bodyFile = join(tmpdir(), `pr-spec-body-${process.pid}.md`);
    writeFileSync(bodyFile, prBody, 'utf-8');
    const prArgs = ['pr', 'create', '--title', prTitle, '--body-file', bodyFile, '--base', integ];
    let prUrl;
    try {
      // createPullRequest: retry transiente com verify por head+base (sem duplicar).
      prUrl = createPullRequest({ prArgs, branch, cwd: repoRoot, timeout: 30000 });
    } finally {
      try { unlinkSync(bodyFile); } catch { /* ignorar */ }
    }
    let prNumber;
    try {
      prNumber = parsePrNumber(prUrl);
    } catch (err) {
      return { ok: false, message: `PR criado mas número não pôde ser extraído: ${err.message}`, fix_hint: `URL: ${prUrl}` };
    }
    log.info(`PR criado: ${prUrl}`);

    // Milestone via REST (CASO 3) — PR = issue p/ milestone
    if (milestoneToApply) {
      log.info(`Aplicando milestone "${milestoneToApply.title}" (#${milestoneToApply.number})...`);
      try {
        setMilestone(prNumber, milestoneToApply.number);
      } catch (err) {
        log.warn(`Não foi possível aplicar milestone: ${err.message}`);
      }
    }

    // Vincular ao projeto (best-effort) — NÃO move board (PR de spec)
    log.info('Vinculando PR ao projeto...');
    try {
      const prNodeId = JSON.parse(sh('gh', ['pr', 'view', String(prNumber), '--json', 'id'], { cwd: repoRoot })).id;
      await addItemToProject(prNodeId);
    } catch (err) {
      log.warn(`Não foi possível vincular PR ao projeto: ${err.message}`);
    }

    return {
      ok: true,
      message: `PR de spec aberto: ${prTitle}`,
      pr_number: Number(prNumber),
      pr_url: prUrl,
      details: [
        `PR: ${prUrl}`,
        `Spec: ${featureDir}`,
        `Milestone: ${milestoneToApply ? milestoneToApply.title : '(nenhum)'}`,
        `Board: não movido (PR de spec)`,
      ],
    };
  },
};
