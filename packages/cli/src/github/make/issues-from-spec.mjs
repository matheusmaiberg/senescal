/**
 * github/make/issues-from-spec.mjs — Cria issue pai a partir do PRD + sub-issues a partir de tasks.md
 *
 * Comando: senescal github make issues-from-spec <feature>
 *
 * Fluxo:
 *   1. Resolve o diretório da feature em docs/especificacoes/<feature>/.
 *   2. Lê prd.md (título) e status.md (owner, status).
 *   3. Cria issue pai (ou reusa existente — dedupe por marcador de spec, não por título).
 *   4. Adiciona issue pai ao projeto e aplica milestone ativo.
 *   5. Lê tasks.md e cria sub-issues vinculadas à issue pai (1 TG = 1 sub-issue).
 *   6. Cada sub-issue herda milestone, labels e assignee do pai (num único edit).
 *   7. Escreve "Depende de: #N" nos corpos a partir das deps por TG do tasks.md.
 *
 * Idempotência: cada issue carrega um marcador HTML invisível
 * `<!-- senescal:spec spec=<feature> tg=<TG-NN> -->` (ou `role=parent`). O
 * dedupe casa por esse marcador — reexecutar não duplica nem cria órfãs.
 *
 * Flags:
 *   --dry-run        Mostra o que seria criado sem chamar GitHub.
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
} from '../lib/github.mjs';
import { ghCli, sh } from '../lib/sh.mjs';
import { createSimpleIssue } from '../lib/issue-create.mjs';
import { REPO_ID, REPO_OWNER, REPO_NAME, STATUS_OPTIONS } from '../lib/config.mjs';
import { resolveFeatureDir } from '#lib/specs';
import { getActiveMilestone } from '../lib/milestones.mjs';
import { issuesConfig } from '../../lib/issues.mjs';
import { extractTasks, taskTgId, parseTaskDeps } from '../lib/spec-tasks.mjs';
import { buildMarker, parseMarker } from '../lib/markers.mjs';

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

/**
 * Marcador HTML invisível que torna a idempotência estável (não depende do
 * título). `parent: true` → umbrella; `tg` presente → sub-issue de um TG; sem
 * nenhum dos dois → sub-issue genérica (`role=sub`, dedupe cai no título) —
 * NUNCA vira parent por engano (bug de sub sem TG marcada como pai).
 *
 * Migrado para markers.mjs (E1): mesma ordem de atributos (`spec=` sempre
 * primeiro) — literal byte-idêntico ao anterior, zero migração de dados.
 */
function specMarker(feature, { tg = null, parent = false } = {}) {
  const attrs = { spec: feature };
  if (parent) attrs.role = 'parent';
  else if (tg) attrs.tg = tg;
  else attrs.role = 'sub';
  return buildMarker('spec', { attrs });
}

const FEATURE_INDEX_LIMIT = 200;

/**
 * Índice de issues candidatas da feature, buscado UMA vez (evita N buscas — 1
 * por task). Indexa por título exato e pelo marcador de spec (PARENT / TG-NN).
 * O `--search <feature>` acha as issues pelo próprio marcador, que contém o nome
 * da feature no body, mesmo que o título tenha mudado.
 */
function fetchFeatureIndex(feature) {
  let issues = [];
  try {
    const raw = ghCli([
      'issue', 'list',
      '--search', feature,
      '--state', 'all',
      '--json', 'number,title,id,url,body',
      '--limit', String(FEATURE_INDEX_LIMIT),
    ]);
    issues = JSON.parse(raw);
  } catch {
    issues = [];
  }
  const byTitle = new Map();
  const byMarker = new Map();
  const wanted = feature.toLowerCase();
  for (const i of issues) {
    byTitle.set(i.title.toLowerCase(), i);
    const parsed = parseMarker('spec', i.body ?? '');
    if (!parsed) continue;
    // Compara `spec=<feature>` de forma EXATA (não regex com o nome interpolado):
    // evita crash com metacaracteres (ex.: "c++") e cross-match de prefixo
    // (ex.: feature "view" casando o marcador de "view-layer").
    const specAttr = parsed.attrs.spec;
    if (!specAttr || specAttr.toLowerCase() !== wanted) continue;
    const tg = parsed.attrs.tg;
    if (tg) {
      const norm = taskTgId(tg); // normaliza zero-padding (TG-1 ≡ TG-01)
      if (norm) byMarker.set(norm, i);
    } else if (parsed.attrs.role?.toLowerCase() === 'parent') {
      byMarker.set('PARENT', i);
    }
  }
  return { byTitle, byMarker, truncated: issues.length >= FEATURE_INDEX_LIMIT };
}

function issueBodyFile(body) {
  const path = join(tmpdir(), `senescal-issue-${Date.now()}-${Math.random().toString(36).slice(2)}.md`);
  writeFileSync(path, body, 'utf8');
  return path;
}

/**
 * Atualiza os campos `issue` e `milestone` no frontmatter de status.md.
 * Preserva formatação, comentários e ordem dos outros campos.
 */
function updateStatusFrontmatter(statusPath, { issueNumber, milestoneTitle }) {
  let content;
  try { content = readFileSync(statusPath, 'utf8'); } catch { return false; }

  const fmMatch = content.match(/^---\r?\n([\s\S]*?)\r?\n---/);
  if (!fmMatch) return false;

  let fm = fmMatch[1];

  // Atualiza ou insere issue
  if (/^issue\s*:/m.test(fm)) {
    fm = fm.replace(/^(issue\s*:\s*).*/m, `$1${issueNumber}`);
  } else {
    fm += `\nissue: ${issueNumber}`;
  }

  // Atualiza ou insere milestone
  if (milestoneTitle) {
    if (/^milestone\s*:/m.test(fm)) {
      fm = fm.replace(/^(milestone\s*:\s*).*/m, `$1"${milestoneTitle}"`);
    } else {
      fm += `\nmilestone: "${milestoneTitle}"`;
    }
  }

  const newContent = content.replace(/^---\r?\n[\s\S]*?\r?\n---/, `---\n${fm.trim()}\n---`);
  try {
    writeFileSync(statusPath, newContent, 'utf8');
    return true;
  } catch { return false; }
}

function createIssue({ title, body, labels, assignee, milestoneTitle, cwd }) {
  // createSimpleIssue: retry transiente com verify (não duplica em 5xx/corpo
  // vazio). Antes era `gh issue create` cru, exposto ao retry genérico do sh.
  const attempt = (a) => createSimpleIssue({ title, body, labels, assignee: a, milestone: milestoneTitle, cwd });

  // Assignee é best-effort: um login inválido (ex.: nome de exibição do
  // `owner:` da spec) NÃO deve derrubar a criação — retenta sem ele. Só vale
  // para erro PERMANENTE (nada foi criado): erro transitório esgotado já
  // passou pelo verify do createSimpleIssue — repetir duplicaria.
  let created;
  try {
    created = attempt(assignee);
  } catch (err) {
    if (!assignee || err?.transient) throw err;
    created = attempt(null);
  }
  const id = JSON.parse(ghCli(['issue', 'view', String(created.number), '--json', 'id'], { cwd })).id;
  return { number: created.number, url: created.url, id };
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
  }, { maxAttempts: 1 });
  if (result.errors) throw new Error(JSON.stringify(result.errors));
  return result.data.createIssue.issue;
}

/**
 * Aplica labels + assignee + milestone num ÚNICO `gh issue edit` (era até 3
 * chamadas separadas). Retorna { ok, warning? } para o chamador acumular avisos
 * em vez de engolir a falha silenciosamente. Retenta sem assignee se o login
 * for inválido, para não perder labels/milestone por causa dele.
 */
function applyIssueEdits(number, { labels, assignee, milestoneTitle }, repoRoot) {
  const base = ['issue', 'edit', String(number)];
  if (labels.length) base.push('--add-label', labels.join(','));
  if (milestoneTitle) base.push('--milestone', milestoneTitle);
  const hasBase = base.length > 3; // há algo além do assignee?
  const full = assignee ? [...base, '--add-assignee', assignee] : base;
  if (full.length === 3) return { ok: true }; // nada a aplicar

  try {
    sh('gh', full, { cwd: repoRoot });
    return { ok: true };
  } catch (err) {
    // Assignee é sempre best-effort (login inválido é a causa comum).
    if (assignee && hasBase) {
      // Retenta sem assignee para não perder labels/milestone por causa dele.
      try {
        sh('gh', base, { cwd: repoRoot });
        return { ok: true, warning: `#${number}: assignee "${assignee}" não aplicado (login inválido?)` };
      } catch (e2) {
        return { ok: false, warning: `#${number}: edit falhou — ${e2.message.split('\n')[0]}` };
      }
    }
    if (assignee && !hasBase) {
      // Só o assignee falhou — não é falha dura, é aviso soft.
      return { ok: true, warning: `#${number}: assignee "${assignee}" não aplicado (login inválido?)` };
    }
    return { ok: false, warning: `#${number}: edit falhou — ${err.message.split('\n')[0]}` };
  }
}

/** Adiciona a issue ao projeto e move para Todo. Retorna { warnings[] } (best-effort visível). */
async function addToBoard(issueNodeId, number, log) {
  const warnings = [];
  let projectItemId = null;
  try {
    const addResult = await addItemToProject(issueNodeId);
    projectItemId = addResult.data?.itemId ?? null;
  } catch (err) {
    warnings.push(`#${number}: não adicionada ao projeto — ${err.message.split('\n')[0]}`);
  }
  if (projectItemId && STATUS_OPTIONS.todo) {
    try {
      await moveToStatus(projectItemId, STATUS_OPTIONS.todo);
    } catch (err) {
      warnings.push(`#${number}: não movida para Todo — ${err.message.split('\n')[0]}`);
    }
  }
  if (log && warnings.length) for (const w of warnings) log.warn(w);
  return { warnings };
}

function projectUrl(number) {
  return `https://github.com/${REPO_OWNER}/${REPO_NAME}/issues/${number}`;
}

function buildSubBody({ parentNumber, featureName, relFeature, task, marker }) {
  return [
    marker,
    `Sub-issue de #${parentNumber} para a feature \`${featureName}\`.`,
    '',
    `**Tarefa:** ${task.title}`,
    ...(task.body ? ['', task.body] : []),
    '',
    '## Spec',
    `- PRD: docs/especificacoes/${relFeature}/prd.md`,
    `- Tasks: docs/especificacoes/${relFeature}/tasks.md`,
  ].join('\n');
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
        fix_hint: 'Uso: senescal github make issues-from-spec <feature>',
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
        fix_hint: 'Verifique o nome da feature ou crie a spec primeiro: senescal docs make spec <feature>',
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
      specMarker(featureName, { parent: true }),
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

    const tasks = extractTasks(tasksContent);

    if (dryRun) {
      const depsPreview = tasks
        .map((t) => ({ tg: taskTgId(t.title), deps: parseTaskDeps(t.body) }))
        .filter((x) => x.deps.length);
      const details = [
        `Feature: ${featureName}`,
        `Diretório: ${featureDir}`,
        `Issue pai: "${parentTitle}"`,
        assignee ? `Assignee: ${assignee}` : null,
        milestoneTitle ? `Milestone: ${milestoneTitle}` : null,
        labels.length ? `Labels: ${labels.join(', ')}` : null,
        '',
        `Sub-issues (${tasks.length}):`,
        ...tasks.slice(0, 30).map((t) => `  - ${t.title}`),
        ...(depsPreview.length ? ['', 'Dependências (Depende de:):', ...depsPreview.map((x) => `  ${x.tg ?? '?'} → ${x.deps.join(', ')}`)] : []),
      ].filter(Boolean);
      return {
        ok: true,
        dry_run: true,
        message: `[dry-run] Criaria issue pai e ${tasks.length} sub-issue(s) para "${featureName}"`,
        details,
      };
    }

    // Índice único da feature (idempotência por marcador + título) — 1 query.
    const index = fetchFeatureIndex(featureName);
    const warnings = [];
    if (index.truncated) {
      warnings.push(
        `Busca de dedupe atingiu o limite de ${FEATURE_INDEX_LIMIT} issues — pode não ter visto todas as existentes. `
        + 'Reexecução é idempotente por marcador/título, mas confira duplicatas.',
      );
    }

    // ── Issue pai ──────────────────────────────────────────────────────────────
    log.info(`Verificando issue pai existente: "${parentTitle}"`);
    let parent = index.byMarker.get('PARENT') ?? index.byTitle.get(parentTitle.toLowerCase());
    if (parent) {
      log.info(`Issue pai existente encontrada: #${parent.number}`);
    } else {
      log.info(`Criando issue pai: "${parentTitle}"`);
      parent = createIssue({ title: parentTitle, body: parentBody, labels, assignee, milestoneTitle, cwd: paths.root });
      log.info(`Issue pai criada: #${parent.number}`);
      const board = await addToBoard(parent.id, parent.number, log);
      warnings.push(...board.warnings);
    }

    // Sincroniza issue/milestone de volta no status.md
    const statusUpdated = updateStatusFrontmatter(statusPath, {
      issueNumber: parent.number,
      milestoneTitle,
    });
    if (statusUpdated) {
      log.info(`status.md atualizado: issue=${parent.number}${milestoneTitle ? `, milestone="${milestoneTitle}"` : ''}`);
    } else {
      warnings.push('Não foi possível atualizar o frontmatter de status.md');
    }

    // ── Sub-issues ─────────────────────────────────────────────────────────────
    if (skipSubtasks) {
      return {
        ok: true,
        message: `Issue pai #${parent.number} pronta (sub-issues ignoradas por --skip-subtasks)`,
        details: [`URL: ${parent.url ?? projectUrl(parent.number)}`],
        data: { parent: parent.number, subIssues: [], warnings },
      };
    }

    if (tasks.length === 0) {
      return {
        ok: true,
        message: `Issue pai #${parent.number} criada — nenhuma tarefa em tasks.md`,
        details: [`URL: ${parent.url ?? projectUrl(parent.number)}`],
        data: { parent: parent.number, subIssues: [], warnings },
      };
    }

    log.info(`Criando ${tasks.length} sub-issue(s)...`);
    const created = []; // { number, tgId, task, body }
    const subLines = [];
    const skipped = [];
    // Mapa TG → número (inclui existentes) para resolver deps entre sub-issues.
    const tgToNumber = new Map();

    for (const task of tasks) {
      const tgId = taskTgId(task.title);
      const subTitle = `${featureName} — ${task.title}`.slice(0, 256);
      const existing = (tgId && index.byMarker.get(tgId)) ?? index.byTitle.get(subTitle.toLowerCase());
      if (existing) {
        skipped.push(`#${existing.number}: ${subTitle}`);
        if (tgId) tgToNumber.set(tgId, existing.number);
        continue;
      }

      const marker = specMarker(featureName, { tg: tgId });
      const subBody = buildSubBody({ parentNumber: parent.number, featureName, relFeature, task, marker });

      try {
        const sub = createSubIssue({ title: subTitle, body: subBody, parentIssueId: parent.id });
        const edit = applyIssueEdits(sub.number, { labels, assignee, milestoneTitle }, paths.root);
        if (edit.warning) warnings.push(edit.warning);
        const board = await addToBoard(sub.id, sub.number, log);
        warnings.push(...board.warnings);

        created.push({ number: sub.number, tgId, task, body: subBody });
        if (tgId) tgToNumber.set(tgId, sub.number);
        subLines.push(`#${sub.number}: ${subTitle}`);
      } catch (err) {
        warnings.push(`Falha ao criar sub-issue "${subTitle}" — ${err.message.split('\n')[0]}`);
        log.warn(`Falha ao criar sub-issue "${subTitle}": ${err.message}`);
      }
    }

    // ── Deps: escreve "Depende de: #N" nos corpos (consumível por sync deps / check queue) ──
    let depsWired = 0;
    for (const c of created) {
      const depNums = parseTaskDeps(c.task.body)
        .map((tg) => tgToNumber.get(tg))
        .filter((n) => n && n !== c.number);
      if (!depNums.length) continue;
      const newBody = `${c.body}\n\n## Dependências\nDepende de: ${depNums.map((n) => `#${n}`).join(', ')}`;
      const tmp = issueBodyFile(newBody);
      try {
        sh('gh', ['issue', 'edit', String(c.number), '--body-file', tmp], { cwd: paths.root });
        depsWired++;
      } catch (err) {
        warnings.push(`#${c.number}: falha ao gravar deps — ${err.message.split('\n')[0]}`);
      } finally {
        try { unlinkSync(tmp); } catch { /* ignorar */ }
      }
    }

    const okMsg = `Issue pai #${parent.number} — ${subLines.length} sub-issue(s) criada(s)`
      + `, ${skipped.length} pulada(s)`
      + (depsWired ? `, ${depsWired} com deps` : '')
      + (warnings.length ? ` · ⚠ ${warnings.length} aviso(s)` : '');

    return {
      ok: true,
      message: okMsg,
      details: [
        `URL: ${parent.url ?? projectUrl(parent.number)}`,
        '',
        ...(subLines.length ? ['Sub-issues criadas:', ...subLines.map((s) => `  ${s}`)] : []),
        ...(skipped.length ? ['Sub-issues já existentes (puladas):', ...skipped.map((s) => `  ${s}`)] : []),
        ...(warnings.length ? ['', 'Avisos (sucesso parcial):', ...warnings.map((w) => `  ⚠ ${w}`)] : []),
      ].filter(Boolean),
      fix_hint: warnings.length
        ? 'Reveja os avisos acima — algumas sub-issues podem estar fora do board/milestone. Reexecutar é seguro (idempotente por marcador).'
        : null,
      next_command: milestone?.number != null
        ? `senescal github sync deps --milestone ${milestone.number}`
        : null,
      data: { parent: parent.number, subIssues: subLines, skipped, depsWired, warnings },
    };
  },
};
