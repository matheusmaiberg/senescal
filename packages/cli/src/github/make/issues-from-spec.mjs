/**
 * github/make/issues-from-spec.mjs — Cria issue pai a partir do PRD + sub-issues a partir de tasks.md
 *
 * Comando: prismanage github make issues-from-spec <feature>
 *
 * Fluxo:
 *   1. Resolve o diretório da feature em docs/especificacoes/<feature>/.
 *   2. Lê prd.md (título) e status.md (owner, status).
 *   3. Cria issue pai (ou reusa existente por título).
 *   4. Adiciona issue pai ao projeto e aplica milestone ativo.
 *   5. Lê tasks.md e cria sub-issues vinculadas à issue pai.
 *   6. Cada sub-issue herda milestone, labels e assignee do pai.
 *
 * Flags:
 *   --dry-run      Mostra o que seria criado sem chamar GitHub.
 *   --skip-subtasks  Só cria a issue pai.
 */

import { readFileSync, writeFileSync, unlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import {
  requireToken,
  addItemToProject,
  moveToStatus,
  execGraphQLSubIssues,
  findIssueByNumber,
} from '../lib/github.mjs';
import { ghCli, sh } from '../lib/sh.mjs';
import { REPO_ID, STATUS_OPTIONS } from '../lib/config.mjs';
import { resolveFeatureDir } from '#lib/specs';
import { getActiveMilestone } from '../lib/milestones.mjs';
import { issuesConfig } from '../../lib/issues.mjs';
import { extractTasks } from '../lib/spec-tasks.mjs';

// ─── helpers ──────────────────────────────────────────────────────────────────

function parseFrontmatter(text) {
  const m = text.match(/^---\r?\n([\s\S]*?)\r?\n---/);
  if (!m) return {};
  const fm = {};
  for (const line of m[1].split(/\r?\n/)) {
    const mm = line.match(/^([A-Za-z_][\w-]*):\s*(.*)$/);
    if (!mm) continue;
    let v = mm[2].trim().replace(/\s+#.*$/, '').trim();
    v = v.replace(/^["']|["']$/g, '');
    fm[mm[1]] = v;
  }
  return fm;
}

function findExistingIssue(title) {
  const q = title.replace(/"/g, '\\"');
  const raw = ghCli([
    'issue', 'list',
    '--search', q,
    '--state', 'all',
    '--json', 'number,title',
    '--limit', '10',
  ]);
  const issues = JSON.parse(raw);
  const lower = title.toLowerCase();
  return issues.find((i) => i.title.toLowerCase() === lower || i.title.toLowerCase().includes(lower));
}

function issueBodyFile(body) {
  const path = join(tmpdir(), `prismanage-issue-${Date.now()}-${Math.random().toString(36).slice(2)}.md`);
  writeFileSync(path, body, 'utf8');
  return path;
}

function createIssue({ title, body, labels, assignee, milestoneTitle }) {
  const tmp = issueBodyFile(body);
  try {
    const args = ['issue', 'create', '--title', title, '--body-file', tmp];
    if (labels.length) args.push('--label', labels.join(','));
    if (milestoneTitle) args.push('--milestone', milestoneTitle);

    // Assignee é best-effort: um login inválido (ex.: nome de exibição do
    // `owner:` da spec) NÃO deve derrubar a criação — retenta sem ele.
    let url;
    try {
      url = sh('gh', assignee ? [...args, '--assignee', assignee] : args);
    } catch (err) {
      if (!assignee) throw err;
      url = sh('gh', args);
    }
    const number = Number(url.split('/').pop());
    const id = JSON.parse(ghCli(['issue', 'view', String(number), '--json', 'id'])).id;
    return { number, url, id };
  } finally {
    try { unlinkSync(tmp); } catch { /* ignorar */ }
  }
}

function createSubIssue({ title, body, parentIssueId }) {
  const mutation = `
    mutation($input: CreateIssueInput!) {
      createIssue(input: $input) {
        issue { id number title url }
      }
    }
  `;
  const result = execGraphQLSubIssues(mutation, {
    input: { repositoryId: REPO_ID, title, body, parentIssueId },
  });
  if (result.errors) throw new Error(JSON.stringify(result.errors));
  return result.data.createIssue.issue;
}

function applyIssueEdits(number, { labels, assignee, milestoneTitle }, repoRoot) {
  if (labels.length) {
    try {
      sh('gh', ['issue', 'edit', String(number), '--add-label', labels.join(',')], { cwd: repoRoot });
    } catch { /* best-effort */ }
  }
  if (assignee) {
    try {
      sh('gh', ['issue', 'edit', String(number), '--add-assignee', assignee], { cwd: repoRoot });
    } catch { /* best-effort */ }
  }
  if (milestoneTitle) {
    try {
      sh('gh', ['issue', 'edit', String(number), '--milestone', milestoneTitle], { cwd: repoRoot });
    } catch { /* best-effort */ }
  }
}

function projectUrl(number) {
  return `https://github.com/${REPO_OWNER}/${REPO_NAME}/issues/${number}`;
}

// ─── plugin ───────────────────────────────────────────────────────────────────

export default {
  name: 'github-make-issues-from-spec',
  description: 'Cria issue pai a partir do PRD e sub-issues a partir de tasks.md',
  when: ['manual'],
  supports_dry_run: true,

  async run(ctx) {
    const { log, paths, args } = ctx;
    const { dryRun, flags } = args;
    const featureName = args.positional[0];
    const skipSubtasks = flags['skip-subtasks'] === true;

    if (!featureName) {
      return {
        ok: false,
        message: 'Argumento obrigatório: nome da feature',
        fix_hint: 'Uso: prismanage github make issues-from-spec <feature>',
      };
    }

    const auth = requireToken();
    if (!auth.ok) {
      return { ok: false, message: auth.error, fix_hint: 'Execute: gh auth login' };
    }

    const featureDir = resolveFeatureDir(ctx, { featureName });
    if (!featureDir) {
      return {
        ok: false,
        message: `Feature "${featureName}" não encontrada em docs/especificacoes/`,
        fix_hint: 'Verifique o nome da feature ou crie a spec primeiro: prismanage docs make spec <feature>',
      };
    }

    const relFeature = featureDir.split(/[\\/]docs[\\/]especificacoes[\\/]/)[1]?.replace(/\\/g, '/') ?? featureName;
    const prdPath = join(featureDir, 'prd.md');
    const statusPath = join(featureDir, 'status.md');
    const tasksPath = join(featureDir, 'tasks.md');

    let prdFm = {};
    let statusFm = {};
    let tasksContent = '';

    try { prdFm = parseFrontmatter(readFileSync(prdPath, 'utf8')); } catch { /* ignora */ }
    try { statusFm = parseFrontmatter(readFileSync(statusPath, 'utf8')); } catch { /* ignora */ }
    try { tasksContent = readFileSync(tasksPath, 'utf8'); } catch { /* ignora */ }

    const featureTitle = prdFm.title || `${featureName} — PRD`;
    const parentTitle = `${featureName}: ${featureTitle}`;
    const owner = statusFm.owner?.trim() || '';

    const iCfg = issuesConfig(ctx);
    const severity = flags.severity ?? 'warn';
    const severityLabel = iCfg.labels[severity] ?? '';
    const labels = [severityLabel].filter(Boolean);
    // `owner` do status.md é um NOME de exibição (quem decide), NÃO um login
    // GitHub — o assignee precisa ser um login válido, então prefere o
    // `default_assignee` do config. (createIssue ainda trata assignee inválido
    // como best-effort, defesa em profundidade.)
    const assignee = iCfg.default_assignee || owner || '';
    const milestone = getActiveMilestone();
    const milestoneTitle = milestone?.title ?? null;

    const parentBody = [
      `Issue de tracking gerada a partir do PRD da feature \`${featureName}\`.`,
      '',
      '## Contexto',
      featureTitle,
      '',
      '## Spec',
      `- PRD: docs/especificacoes/${relFeature}/prd.md`,
      `- Status: docs/especificacoes/${relFeature}/status.md`,
      `- Tasks: docs/especificacoes/${relFeature}/tasks.md`,
    ].join('\n');

    if (dryRun) {
      const tasks = extractTasks(tasksContent);
      const details = [
        `Feature: ${featureName}`,
        `Diretório: ${featureDir}`,
        `Issue pai: "${parentTitle}"`,
        assignee ? `Assignee: ${assignee}` : null,
        milestoneTitle ? `Milestone: ${milestoneTitle}` : null,
        labels.length ? `Labels: ${labels.join(', ')}` : null,
        '',
        `Sub-issues (${tasks.length}):`,
        ...tasks.slice(0, 20).map((t) => `  - ${t.title}`),
      ].filter(Boolean);
      return {
        ok: true,
        dry_run: true,
        message: `[dry-run] Criaria issue pai e ${tasks.length} sub-issue(s) para "${featureName}"`,
        details,
      };
    }

    // ── Issue pai ──────────────────────────────────────────────────────────────
    log.info(`Verificando issue pai existente: "${parentTitle}"`);
    let parent = findExistingIssue(parentTitle);
    if (parent) {
      log.info(`Issue pai existente encontrada: #${parent.number}`);
    } else {
      log.info(`Criando issue pai: "${parentTitle}"`);
      parent = createIssue({ title: parentTitle, body: parentBody, labels, assignee, milestoneTitle });
      log.info(`Issue pai criada: #${parent.number}`);

      log.info('Adicionando issue pai ao projeto...');
      let parentProjectItemId;
      try {
        const addResult = await addItemToProject(parent.id);
        parentProjectItemId = addResult.data?.itemId ?? null;
      } catch (err) {
        log.warn(`Não foi possível adicionar issue ao projeto: ${err.message}`);
      }

      if (parentProjectItemId && STATUS_OPTIONS.todo) {
        log.info('Movendo issue pai para "Todo"...');
        try {
          await moveToStatus(parentProjectItemId, STATUS_OPTIONS.todo);
        } catch (err) {
          log.warn(`Não foi possível mover issue para Todo: ${err.message}`);
        }
      }
    }

    // ── Sub-issues ─────────────────────────────────────────────────────────────
    if (skipSubtasks) {
      return {
        ok: true,
        message: `Issue pai #${parent.number} pronta (sub-issues ignoradas por --skip-subtasks)`,
        details: [`URL: ${parent.url ?? projectUrl(parent.number)}`],
      };
    }

    const tasks = extractTasks(tasksContent);
    if (tasks.length === 0) {
      return {
        ok: true,
        message: `Issue pai #${parent.number} criada — nenhuma tarefa em tasks.md`,
        details: [`URL: ${parent.url ?? projectUrl(parent.number)}`],
      };
    }

    log.info(`Criando ${tasks.length} sub-issue(s)...`);
    const subIssues = [];
    const skipped = [];

    for (const task of tasks) {
      const subTitle = `${featureName} — ${task.title}`.slice(0, 256);
      const existing = findExistingIssue(subTitle);
      if (existing) {
        skipped.push(`#${existing.number}: ${subTitle}`);
        continue;
      }

      const subBody = [
        `Sub-issue de #${parent.number} para a feature \`${featureName}\`.`,
        '',
        `**Tarefa:** ${task.title}`,
        ...(task.body ? ['', task.body] : []),
        '',
        '## Spec',
        `- PRD: docs/especificacoes/${relFeature}/prd.md`,
        `- Tasks: docs/especificacoes/${relFeature}/tasks.md`,
      ].join('\n');

      try {
        const sub = createSubIssue({ title: subTitle, body: subBody, parentIssueId: parent.id });
        applyIssueEdits(sub.number, { labels, assignee, milestoneTitle }, paths.root);
        let subProjectItemId;
        try {
          const addResult = await addItemToProject(sub.id);
          subProjectItemId = addResult.data?.itemId ?? null;
        } catch { /* best-effort */ }
        if (subProjectItemId && STATUS_OPTIONS.todo) {
          try { await moveToStatus(subProjectItemId, STATUS_OPTIONS.todo); } catch { /* best-effort */ }
        }
        subIssues.push(`#${sub.number}: ${subTitle}`);
      } catch (err) {
        log.warn(`Falha ao criar sub-issue "${subTitle}": ${err.message}`);
      }
    }

    return {
      ok: true,
      message: `Issue pai #${parent.number} — ${subIssues.length} sub-issue(s) criada(s), ${skipped.length} pulada(s)`,
      details: [
        `URL: ${parent.url ?? projectUrl(parent.number)}`,
        '',
        ...(subIssues.length ? ['Sub-issues criadas:', ...subIssues.map((s) => `  ${s}`)] : []),
        ...(skipped.length ? ['Sub-issues já existentes (puladas):', ...skipped.map((s) => `  ${s}`)] : []),
      ].filter(Boolean),
    };
  },
};
