/**
 * github/check/context.mjs — Contexto da sessão de trabalho
 *
 * Comando: prismanage github check context
 *          prismanage github check context --agent-format
 *
 * Agrega em uma chamada:
 *   - Branch atual
 *   - PR aberto (número, título, draft/open, URL)
 *   - Task(s) In Progress no board
 *   - Resumo de reviews pendentes
 *   - Idade do build em dist/
 *   - Todos os milestones do repositório (ativo destacado)
 *
 * Com --agent-format: retorna texto plano pronto para injetar no prompt de
 * um subagente (REPO, WORKDIR, MILESTONE_ATIVO, MILESTONES, MILESTONE_DOC,
 * ISSUES_ABERTAS, BRANCH_ATUAL, PR_ABERTO). Sem formatação ANSI, sem JSON.
 *
 * Usar no início de cada sessão para ter contexto completo sem
 * precisar rodar 4 comandos separados.
 *
 * Read-only — não modifica nada.
 */

import fsSync from 'node:fs';
import nodePath from 'node:path';
import { requireToken, listProjectItemsAsync } from '../lib/github.mjs';
import { REPO_OWNER, REPO_NAME } from '../lib/config.mjs';
import { getCurrentBranch } from '../lib/sh.mjs';
import { execRESTAsync } from '../lib/transport/graphql.mjs';
import { getActiveMilestone, getActiveMilestoneDocPath, listMilestonesAsync, resolveMilestoneDocPath, milestoneSlug } from '../lib/milestones.mjs';

/**
 * Retorna o caminho relativo docs/milestones/<arquivo>.md para o milestone ativo.
 * Resolve via regras unificadas em lib/milestones.mjs.
 */
function milestoneDocPath(title, repoRoot) {
  const abs = resolveMilestoneDocPath(title, repoRoot);
  if (!abs) return `docs/milestones/${milestoneSlug(title)}.md`;
  return nodePath.relative(repoRoot, abs).replace(/\\/g, '/');
}

function buildAge(distDir) {
  try {
    const indexHtml = nodePath.join(distDir, 'index.html');
    const stat = fsSync.statSync(indexHtml);
    const ageMins = Math.round((Date.now() - stat.mtimeMs) / 60000);
    if (ageMins < 60) return `${ageMins}min atrás`;
    const ageH = Math.round(ageMins / 60);
    if (ageH < 24) return `${ageH}h atrás`;
    return `${Math.round(ageH / 24)}d atrás`;
  } catch {
    return null;
  }
}

const STATE_ICON = {
  APPROVED: '✓',
  CHANGES_REQUESTED: '✗',
  COMMENTED: '·',
  DISMISSED: null,
  PENDING: null,
};

/**
 * Formata um milestone para exibição no contexto.
 * @param {{ number: number, title: string, state: string, open_issues: number, closed_issues: number, due_on: string|null }} m
 * @param {boolean} isActive
 * @returns {string}
 */
export function formatMilestone(m, isActive) {
  const open = m.open_issues ?? 0;
  const closed = m.closed_issues ?? 0;
  const total = open + closed;
  const pct = total > 0 ? Math.round((closed / total) * 100) : 0;
  const progress = total > 0 ? `${closed}/${total} (${pct}%)` : 'sem issues';
  const stateTag = m.state !== 'open' ? ` [${m.state}]` : ' (open)';
  const due = m.due_on ? ` — vence em ${m.due_on.slice(0, 10)}` : '';
  const marker = isActive ? '→ ' : '  ';
  return `${marker}#${m.number} "${m.title}"${stateTag} — ${progress}${due}`;
}

/**
 * Retorna um resumo da lista de milestones (total, abertos, fechados).
 * @param {Array<{ state: string }>} [all]
 * @returns {string}
 */
function milestonesSummary(all) {
  try {
    if (!all || all.length === 0) return 'indisponível';
    const open = all.filter(m => m.state === 'open').length;
    const closed = all.filter(m => m.state === 'closed').length;
    return `${all.length} total (${open} open, ${closed} closed)`;
  } catch {
    return 'indisponível';
  }
}

export default {
  name: 'github-check-context',
  description: 'Contexto da sessão: branch, PR, board task, reviews pendentes, build age',
  severity: 'warn',
  when: ['manual'],
  supports_dry_run: false, // read-only — dry-run não se aplica

  async run({ log, paths, args }) {
    const auth = requireToken();
    if (!auth.ok) {
      return { ok: false, message: auth.error, fix_hint: 'Execute: gh auth login' };
    }

    const agentFormat = args?.flags?.['agent-format'] === true || args?.flags?.['for-agent'] === true;

    const branch = getCurrentBranch(paths.root);
    const distDir = nodePath.join(paths.root, 'app', 'dist');

    log.info('Carregando contexto...');

    // ── 1. PR aberto, board, milestones e CI (paralelo) ───────────────────────

    const repo = `${REPO_OWNER}/${REPO_NAME}`;

    const [prResult, boardResult, milestonesResult, ciRunsResult] = await Promise.allSettled([
      // Item 2: gh pr list → REST /pulls?head=owner:branch (zero spawn)
      (async () => {
        const prs = await execRESTAsync(
          `/repos/${REPO_OWNER}/${REPO_NAME}/pulls?head=${REPO_OWNER}:${encodeURIComponent(branch)}&state=open&per_page=10`
        );
        const raw = prs[0] ?? null;
        if (!raw) return null;
        // Normaliza shape REST → shape esperado pelo context (draft→isDraft, html_url→url)
        return {
          number: raw.number,
          title: raw.title,
          url: raw.html_url,
          isDraft: raw.draft ?? false,
        };
      })(),
      // listProjectItemsAsync usa getProjectIdAsync internamente — não bloqueia o event loop
      listProjectItemsAsync(),
      // listMilestonesAsync — variante async via fetch nativo (zero spawn)
      listMilestonesAsync({ state: 'all' }),
      // Item 3: gh run list → REST /actions/runs?branch=... (zero spawn)
      // paginate:false — o endpoint retorna envelope-objeto { total_count, workflow_runs:[...] };
      // apenas a 1ª página é consumida (data[0].workflow_runs); páginas extras seriam
      // round-trips sequenciais jogados fora — cortamos aqui para evitar latência desperdiçada.
      (async () => {
        const data = await execRESTAsync(
          `/repos/${REPO_OWNER}/${REPO_NAME}/actions/runs?branch=${encodeURIComponent(branch)}&per_page=30`,
          { paginate: false }
        );
        // REST retorna objeto { workflow_runs: [...] } envolvido por execRESTAsync como array
        // execRESTAsync faz push do objeto inteiro (não é array de top-level), então extraímos
        const runs = Array.isArray(data) && data[0]?.workflow_runs
          ? data[0].workflow_runs
          : (Array.isArray(data) ? data : []);
        return runs
          .filter(r => r.conclusion === 'failure')
          .slice(0, 3)
          .map(r => ({
            name: r.name,
            headBranch: r.head_branch,
            url: r.html_url,
            conclusion: r.conclusion,
          }));
      })(),
    ]);

    const pr = prResult.status === 'fulfilled' ? prResult.value : null;
    const allBoardItems = boardResult.status === 'fulfilled' ? boardResult.value : [];
    const allMilestones = milestonesResult.status === 'fulfilled' ? milestonesResult.value : [];
    const failedRuns = ciRunsResult.status === 'fulfilled' ? ciRunsResult.value : [];

    // ── --agent-format: output estruturado para injeção em prompt de subagente ──
    // Retorna texto plano key: value e encerra — sem as etapas pesadas (board, CI).

    if (agentFormat) {
      const workdir = paths.root;

      let milestoneActive = 'nenhum';
      let milestoneDoc = 'nenhum';
      let issuesAbertas = 'nenhuma';

      const activeMilestone = getActiveMilestone();
      const activeMilestoneDoc = getActiveMilestoneDocPath(paths.root);
      if (activeMilestone) {
        const m = allMilestones.find(x => x.number === activeMilestone.number);
        let stateTag = ' (open)';
        let progress = '';
        if (m) {
          const open   = m.open_issues   ?? 0;
          const closed = m.closed_issues ?? 0;
          const total  = open + closed;
          stateTag  = m.state !== 'open' ? ` [${m.state}]` : ' (open)';
          progress  = total > 0 ? ` — ${closed}/${total}` : ' — 0/0';
        }
        milestoneActive = `#${activeMilestone.number} "${activeMilestone.title}"${stateTag}${progress}`;
        milestoneDoc = activeMilestoneDoc?.docPath ?? 'nenhum';

        // Listar issues abertas do milestone via REST (best-effort, zero spawn)
        try {
          const issues = await execRESTAsync(
            `/repos/${REPO_OWNER}/${REPO_NAME}/issues?milestone=${activeMilestone.number}&state=open&per_page=100`
          );
          const numbers = issues.filter(i => !i.pull_request).map(i => i.number);
          issuesAbertas = numbers.length > 0 ? numbers.join(',') : 'nenhuma';
        } catch { /* best-effort */ }
      }

      const prValue = pr ? `#${pr.number}` : 'nenhum';

      const lines = [
        `REPO: ${repo}`,
        `WORKDIR: ${workdir}`,
        `MILESTONE_ATIVO: ${milestoneActive}`,
        `MILESTONES: ${milestonesSummary(allMilestones)}`,
        `MILESTONE_DOC: ${milestoneDoc}`,
        `ISSUES_ABERTAS: ${issuesAbertas}`,
        `BRANCH_ATUAL: ${branch}`,
        `PR_ABERTO: ${prValue}`,
      ];

      process.stdout.write(lines.join('\n') + '\n');

      return {
        ok: true,
        message: 'agent-format emitido',
        details: [],
      };
    }

    // ── 2. Board tasks In Progress ────────────────────────────────────────────

    let inProgress = [];
    try {
      inProgress = allBoardItems.filter(i => i.status === 'In Progress');

      // Tenta associar task à branch pelo número da issue no nome da branch.
      // Padrao do projeto: <prefix>/issue-<numero>[-descricao]
      const branchNumMatch = branch.match(/[/-]issue-(\d+)(?:[-_]|$)/i);
      if (branchNumMatch) {
        const n = branchNumMatch[1];
        const linked = inProgress.filter(i => String(i.number) === n);
        if (linked.length) inProgress = linked; // prioriza task vinculada
      }
    } catch { /* best-effort */ }

    // ── 3. Reviews + 5. Jobs de CI em paralelo ────────────────────────────────

    let reviewCount = 0;
    let hasChangesRequested = false;
    let ciErrors = [];

    await Promise.all([
      // Item 4: gh pr view --json reviews,comments → 2 fetches REST paralelos (zero spawn)
      (async () => {
        if (!pr) return;
        try {
          const [reviewsData, commentsData] = await Promise.all([
            execRESTAsync(`/repos/${REPO_OWNER}/${REPO_NAME}/pulls/${pr.number}/reviews`),
            execRESTAsync(`/repos/${REPO_OWNER}/${REPO_NAME}/issues/${pr.number}/comments`),
          ]);
          // REST reviews: { state, body, submitted_at, user } — normaliza para shape consumido
          const reviews = (reviewsData ?? []).filter(r => STATE_ICON[r.state] != null && r.body?.trim());
          const comments = (commentsData ?? []).filter(c => c.body?.trim());
          reviewCount = reviews.length + comments.length;
          hasChangesRequested = reviews.some(r => r.state === 'CHANGES_REQUESTED');
        } catch { /* best-effort */ }
      })(),
      // Resumo de CI: usa apenas os dados já disponíveis do run list (name, headBranch, url).
      // Elimina os 3× gh run view (cada um ~1.3s) que dominavam a fase 2.
      // Detalhe de jobs fica disponível via `gh run view <id>` manual se necessário.
      (async () => {
        ciErrors = failedRuns.map(run => ({ name: run.name, branch: run.headBranch, url: run.url, failedJobs: [] }));
      })(),
    ]);

    // ── 4. Build age ──────────────────────────────────────────────────────────

    const age = buildAge(distDir);

    // ── Montar output ─────────────────────────────────────────────────────────

    const details = [];

    // Branch
    details.push(`Branch: ${branch}`);

    // PR
    if (pr) {
      const draftLabel = pr.isDraft ? ' [DRAFT]' : '';
      details.push(`PR #${pr.number}${draftLabel}: ${pr.title}`);
      details.push(`  ${pr.url}`);
    } else {
      details.push(`PR: nenhum aberto → prismanage github sync pr <substring> para criar`);
    }

    // Board
    if (inProgress.length) {
      details.push('');
      for (const t of inProgress) {
        const num = t.number ? `#${t.number} ` : '';
        details.push(`Board: [In Progress] ${num}${t.title}`);
      }
    } else {
      details.push(`Board: nenhuma task In Progress`);
    }

    // Milestones — todos, com o ativo destacado
    details.push('');
    const activeMilestone = getActiveMilestone();
    try {
      if (allMilestones.length === 0) {
        details.push('Milestones: nenhum → prismanage github sync milestone <nome>');
      } else {
        details.push(`Milestones: ${allMilestones.length} encontrado(s)`);
        const sorted = allMilestones.sort((a, b) => b.number - a.number);
        const limit = 15;
        for (const m of sorted.slice(0, limit)) {
          const isActive = activeMilestone?.number === m.number;
          details.push(formatMilestone(m, isActive));
          if (isActive) {
            details.push(`    → ${milestoneDocPath(m.title, paths.root)}`);
          }
        }
        if (sorted.length > limit) {
          details.push(`  ... e mais ${sorted.length - limit} milestone(s) anterior(es)`);
        }
      }
    } catch {
      // Fallback: exibe apenas o ativo, se houver
      if (activeMilestone) {
        details.push(`Milestone: #${activeMilestone.number} "${activeMilestone.title}"`);
        details.push(`  → ${milestoneDocPath(activeMilestone.title, paths.root)}`);
      } else {
        details.push('Milestones: nenhum ativo → prismanage github sync milestone <nome>');
      }
    }

    // Reviews
    details.push('');
    if (!pr) {
      details.push('Reviews: N/A (sem PR)');
    } else if (reviewCount === 0) {
      details.push('Reviews: nenhuma pendente');
    } else {
      const changesLabel = hasChangesRequested ? ' ✗ CHANGES REQUESTED' : '';
      details.push(`Reviews: ${reviewCount} pendente(s)${changesLabel} → prismanage github check reviews --json`);
    }

    // Build
    details.push('');
    if (age) {
      details.push(`Build: dist/ gerado ${age}`);
    } else {
      details.push(`Build: dist/ não encontrado → prismanage build run full`);
    }

    // CI
    details.push('');
    if (ciErrors.length === 0) {
      details.push('CI: sem erros recentes');
    } else {
      for (const run of ciErrors) {
        details.push(`CI ✗ [${run.branch}] ${run.name}`);
        for (const { job, steps } of run.failedJobs) {
          const stepList = steps.length ? ` → ${steps.join(', ')}` : '';
          details.push(`  • ${job}${stepList}`);
        }
        details.push(`  ${run.url}`);
      }
    }

    // ── Mensagem de resumo ────────────────────────────────────────────────────

    const prLabel = pr ? `PR #${pr.number}` : 'sem PR';
    const taskLabel = inProgress.length
      ? inProgress.map(t => (t.number ? `#${t.number}` : t.title.slice(0, 20))).join(', ')
      : 'sem task';
    const reviewLabel = reviewCount ? `${reviewCount} review(s)` : 'sem reviews';
    const buildLabel = age ? `build ${age}` : 'sem build';
    const ciLabel = ciErrors.length ? `${ciErrors.length} CI erro(s)` : 'CI ok';

    return {
      ok: true,
      message: `${branch} · ${prLabel} · ${taskLabel} · ${reviewLabel} · ${buildLabel} · ${ciLabel}`,
      details,
    };
  },
};
