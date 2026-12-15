/**
 * github/sync/subtasks.mjs — Gerencia sub-issues de uma issue
 *
 * Comando: senescal github sync subtasks <#issue|titulo>
 *          senescal github sync subtasks <#issue|titulo> --create <titulo-sub>
 *          senescal github sync subtasks <#issue|titulo> --link <numero>
 *
 * A issue pai aceita número (`15`, `#15`) ou substring do título. A resolução
 * é determinística: número → repositório direto; título → Projects board com
 * fallback para issues abertas do repo (issues fora do board também funcionam).
 *
 * Flags:
 *   --create, -c  Criar nova sub-issue com este título
 *   --link, -l    Vincular issue existente como sub-issue (número)
 *   (sem flag)    Lista as sub-issues da issue
 *
 * Nota: usa GraphQL-Features: sub_issues (API experimental do GitHub)
 */

import {
  requireToken,
  resolveIssueRef,
  findIssueWithMetadata,
  addItemToProject,
  moveToStatus,
  execGraphQLSubIssues,
} from '../lib/github.mjs';

import { REPO_ID, STATUS_OPTIONS } from '../lib/config.mjs';
import { sh } from '../lib/sh.mjs';

export default {
  name: 'github-sync-subtasks',
  description: 'Lista, cria ou vincula sub-issues de uma issue (aceita #número ou título)',
  when: ['manual'],
  supports_dry_run: true,
  usage: [
    'senescal github sync subtasks <#issue|titulo>                     # lista sub-issues',
    'senescal github sync subtasks <#issue|titulo> --create "<titulo>" # cria sub-issue',
    'senescal github sync subtasks <#issue|titulo> --link <numero>     # vincula existente',
  ],

  async run(ctx) {
    const { log, args } = ctx;
    const { dryRun, flags, positional } = args;

    const titleQuery  = positional[0];
    const createTitle = flags.create ?? flags.c;
    const linkNumber  = flags.link   ?? flags.l;

    if (!titleQuery) {
      return {
        ok: false,
        message: 'Argumento obrigatório: número (#N) ou substring do título da issue',
        fix_hint: 'Uso: senescal github sync subtasks <#issue|titulo> [--create <titulo>] [--link <numero>]',
      };
    }

    const auth = requireToken();
    if (!auth.ok) {
      return { ok: false, message: auth.error, fix_hint: 'Execute: gh auth login' };
    }

    // Encontrar issue pai (número → repo direto; título → board com fallback repo)
    log.info(`Buscando issue: "${titleQuery}"`);
    let issue;
    try {
      issue = resolveIssueRef(titleQuery);
    } catch (err) {
      return { ok: false, message: err.message, fix_hint: 'Use o número da issue (#N) para busca exata' };
    }
    log.info(`Encontrada: #${issue.number} — "${issue.title}"`);

    // ── Criar sub-issue ──────────────────────────────────────────────────────
    if (createTitle) {
      if (dryRun) {
        return {
          ok: true,
          dry_run: true,
          message: `Criaria sub-issue "${createTitle}" vinculada a #${issue.number}`,
          details: [`Parent: #${issue.number} — ${issue.title}`, `Nova sub-issue: "${createTitle}"`],
        };
      }

      // Buscar metadados do pai para herdar
      let parentMeta = { labels: [], assignees: [], milestone: null };
      try {
        parentMeta = findIssueWithMetadata(issue.number);
      } catch {
        log.warn('Não foi possível buscar metadados do pai — sub-issue será criada sem herança');
      }

      log.info(`Criando sub-issue: "${createTitle}"`);
      const mutation = `
        mutation($input: CreateIssueInput!) {
          createIssue(input: $input) {
            issue { id number title url }
          }
        }
      `;
      const result = execGraphQLSubIssues(mutation, {
        input: { repositoryId: REPO_ID, title: createTitle, parentIssueId: issue.issueId },
      }, { maxAttempts: 1 });

      if (result.errors) {
        return { ok: false, message: `GraphQL error: ${JSON.stringify(result.errors)}` };
      }

      const sub = result.data.createIssue.issue;
      const repoRoot = ctx.paths.root;

      // Herdar labels
      if (parentMeta.labels.length) {
        log.info(`Herdando labels: ${parentMeta.labels.join(', ')}`);
        try {
          sh('gh', ['issue', 'edit', String(sub.number), '--add-label', parentMeta.labels.join(',')], { cwd: repoRoot });
        } catch (err) {
          log.warn(`Não foi possível aplicar labels: ${err.message}`);
        }
      }

      // Herdar assignees
      if (parentMeta.assignees.length) {
        log.info(`Herdando assignees: ${parentMeta.assignees.join(', ')}`);
        try {
          sh('gh', ['issue', 'edit', String(sub.number), '--add-assignee', parentMeta.assignees.join(',')], { cwd: repoRoot });
        } catch (err) {
          log.warn(`Não foi possível aplicar assignees: ${err.message}`);
        }
      }

      // Herdar milestone (gh issue edit --milestone espera título)
      if (parentMeta.milestone) {
        log.info(`Herdando milestone: #${parentMeta.milestone.number} "${parentMeta.milestone.title}"`);
        try {
          sh('gh', ['issue', 'edit', String(sub.number), '--milestone', parentMeta.milestone.title], { cwd: repoRoot });
        } catch (err) {
          log.warn(`Não foi possível aplicar milestone: ${err.message}`);
        }
      }

      // Adicionar ao projeto
      log.info('Adicionando sub-issue ao projeto...');
      let subProjectItemId;
      try {
        const addResult = await addItemToProject(sub.id);
        subProjectItemId = addResult.data?.itemId ?? null;
      } catch (err) {
        log.warn(`Não foi possível adicionar sub-issue ao projeto: ${err.message}`);
      }

      if (subProjectItemId && STATUS_OPTIONS.todo) {
        log.info('Movendo sub-issue para "Todo"...');
        try {
          await moveToStatus(subProjectItemId, STATUS_OPTIONS.todo);
        } catch (err) {
          log.warn(`Não foi possível mover sub-issue para Todo: ${err.message}`);
        }
      }

      return {
        ok: true,
        message: `Sub-issue criada: #${sub.number} — "${sub.title}"`,
        details: [
          `URL: ${sub.url}`,
          parentMeta.labels.length ? `Labels: ${parentMeta.labels.join(', ')}` : null,
          parentMeta.assignees.length ? `Assignees: ${parentMeta.assignees.join(', ')}` : null,
          parentMeta.milestone ? `Milestone: #${parentMeta.milestone.number} "${parentMeta.milestone.title}"` : null,
        ].filter(Boolean),
      };
    }

    // ── Vincular sub-issue existente ─────────────────────────────────────────
    if (linkNumber) {
      log.info(`Buscando issue #${linkNumber}...`);
      let subIssue;
      try {
        subIssue = resolveIssueRef(linkNumber);
      } catch (err) {
        return { ok: false, message: err.message };
      }

      if (dryRun) {
        return {
          ok: true,
          dry_run: true,
          message: `Vincularia #${subIssue.number} como sub-issue de #${issue.number}`,
          details: [`Parent: #${issue.number} — ${issue.title}`, `Sub-issue: #${subIssue.number} — ${subIssue.title}`],
        };
      }

      log.info(`Vinculando #${subIssue.number} como sub-issue de #${issue.number}...`);
      const mutation = `
        mutation($input: AddSubIssueInput!) {
          addSubIssue(input: $input) {
            issue { title number }
            subIssue { title number }
          }
        }
      `;
      const result = execGraphQLSubIssues(mutation, {
        input: { issueId: issue.issueId, subIssueId: subIssue.issueId },
      }, { maxAttempts: 1 });

      if (result.errors) {
        return { ok: false, message: `GraphQL error: ${JSON.stringify(result.errors)}` };
      }

      return {
        ok: true,
        message: `Sub-issue vinculada: #${subIssue.number} → #${issue.number}`,
        details: [`#${subIssue.number}: ${subIssue.title}`],
      };
    }

    // ── Listar sub-issues (read-only, dry-run não muda comportamento) ────────
    log.info('Buscando sub-issues...');
    const query = `
      query($id: ID!) {
        node(id: $id) {
          ... on Issue {
            subIssues(first: 50) {
              nodes { number title state }
            }
            subIssuesSummary { total completed percentCompleted }
          }
        }
      }
    `;
    const result = execGraphQLSubIssues(query, { id: issue.issueId });

    if (result.errors) {
      return { ok: false, message: `GraphQL error: ${JSON.stringify(result.errors)}` };
    }

    const subIssues = result.data.node.subIssues.nodes ?? [];
    const summary   = result.data.node.subIssuesSummary ?? {};

    const lines = [
      `Sub-issues de #${issue.number}: "${issue.title}"`,
      `Progresso: ${summary.completed ?? 0}/${summary.total ?? 0} (${summary.percentCompleted ?? 0}%)`,
    ];

    if (subIssues.length === 0) {
      lines.push('(nenhuma sub-issue)');
    } else {
      for (const sub of subIssues) {
        const state = sub.state.padEnd(10);
        lines.push(`#${sub.number} [${state}] ${sub.title}`);
      }
    }

    return {
      ok: true,
      message: `${subIssues.length} sub-issue(s) encontrada(s)`,
      details: lines,
    };
  },
};
