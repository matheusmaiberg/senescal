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
import { requireToken, listProjectItems } from '../lib/github.mjs';
import { REPO_OWNER, REPO_NAME } from '../lib/config.mjs';
import { getCurrentBranch, ghCli } from '../lib/sh.mjs';
import { getActiveMilestone, listMilestones } from '../lib/milestones.mjs';

/**
 * Converte o título de um milestone em slug para o caminho docs/milestones/.
 * Ex.: "Wave 4: Consolidation" → "onda-4-consolidacao"
 */
function milestoneSlug(title) {
  const wordMap = {
    wave: 'onda',
    consolidation: 'consolidacao',
    foundation: 'fundacao',
    growth: 'crescimento',
    launch: 'lancamento',
    cleanup: 'limpeza',
    stabilization: 'estabilizacao',
    optimization: 'otimizacao',
    migration: 'migracao',
    integration: 'integracao',
  };
  return title
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '') // remove diacríticos (ã→a, ç→c, etc.)
    .replace(/[^a-z0-9\s]/g, '')    // remove pontuação
    .split(/\s+/)
    .filter(Boolean)
    .map(word => wordMap[word] ?? word)
    .join('-');
}

/**
 * Retorna o caminho relativo docs/milestones/<slug>.md para o milestone ativo.
 * O arquivo pode ou não existir ainda (referência aspiracional).
 */
function milestoneDocPath(title) {
  return `docs/milestones/${milestoneSlug(title)}.md`;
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
 * @returns {string}
 */
function milestonesSummary() {
  try {
    const all = listMilestones({ state: 'all' });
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

    // ── 1. PR aberto ──────────────────────────────────────────────────────────

    let pr = null;
    try {
      const prs = JSON.parse(
        ghCli(['pr', 'list', '--head', branch, '--state', 'open', '--json', 'number,url,title,isDraft,reviewDecision'])
      );
      pr = prs[0] ?? null;
    } catch { /* best-effort */ }

    // ── --agent-format: output estruturado para injeção em prompt de subagente ──
    // Retorna texto plano key: value e encerra — sem as etapas pesadas (board, CI).

    if (agentFormat) {
      const repo = `${REPO_OWNER}/${REPO_NAME}`;
      const workdir = paths.root;

      let milestoneActive = 'nenhum';
      let milestoneDoc = 'nenhum';
      let issuesAbertas = 'nenhuma';

      const activeMilestone = getActiveMilestone();
      if (activeMilestone) {
        let stateTag = ' (open)';
        let progress = '';
        try {
          const milestones = listMilestones({ state: 'open' });
          const m = milestones.find(x => x.number === activeMilestone.number);
          if (m) {
            const open   = m.open_issues   ?? 0;
            const closed = m.closed_issues ?? 0;
            const total  = open + closed;
            stateTag  = m.state !== 'open' ? ` [${m.state}]` : ' (open)';
            progress  = total > 0 ? ` — ${closed}/${total}` : ' — 0/0';
          }
        } catch { /* best-effort */ }
        milestoneActive = `#${activeMilestone.number} "${activeMilestone.title}"${stateTag}${progress}`;
        milestoneDoc = milestoneDocPath(activeMilestone.title);

        // Listar issues abertas do milestone via REST (best-effort)
        try {
          const issuesRaw = ghCli([
            'api',
            `repos/${repo}/issues`,
            '-X', 'GET',
            '-f', `milestone=${activeMilestone.number}`,
            '-f', 'state=open',
            '-f', 'per_page=100',
          ]);
          const issues = JSON.parse(issuesRaw);
          const numbers = issues.filter(i => !i.pull_request).map(i => i.number);
          issuesAbertas = numbers.length > 0 ? numbers.join(',') : 'nenhuma';
        } catch { /* best-effort */ }
      }

      const prValue = pr ? `#${pr.number}` : 'nenhum';

      const lines = [
        `REPO: ${repo}`,
        `WORKDIR: ${workdir}`,
        `MILESTONE_ATIVO: ${milestoneActive}`,
        `MILESTONES: ${milestonesSummary()}`,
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
      const all = listProjectItems();
      inProgress = all.filter(i => i.status === 'In Progress');

      // Tenta associar task à branch pelo número da issue no nome da branch
      const branchNumMatch = branch.match(/[/-](\d{2,})/);
      if (branchNumMatch) {
        const n = branchNumMatch[1];
        const linked = inProgress.filter(i => String(i.number) === n);
        if (linked.length) inProgress = linked; // prioriza task vinculada
      }
    } catch { /* best-effort */ }

    // ── 3. Reviews ────────────────────────────────────────────────────────────

    let reviewCount = 0;
    let hasChangesRequested = false;
    if (pr) {
      try {
        const data = JSON.parse(ghCli(['pr', 'view', String(pr.number), '--json', 'reviews,comments']));
        const reviews = (data.reviews ?? []).filter(r => STATE_ICON[r.state] != null && r.body?.trim());
        const comments = (data.comments ?? []).filter(c => c.body?.trim());
        reviewCount = reviews.length + comments.length;
        hasChangesRequested = reviews.some(r => r.state === 'CHANGES_REQUESTED');
      } catch { /* best-effort */ }
    }

    // ── 4. Build age ──────────────────────────────────────────────────────────

    const age = buildAge(distDir);

    // ── 5. Últimos erros de CI ────────────────────────────────────────────────

    let ciErrors = [];
    try {
      const runs = JSON.parse(
        ghCli(['run', 'list', '--repo', `${REPO_OWNER}/${REPO_NAME}`, '--limit', '30', '--json', 'databaseId,conclusion,name,headBranch,url'], { timeout: 15000 })
      );
      const failed = runs.filter(r => r.conclusion === 'failure').slice(0, 3);
      for (const run of failed) {
        try {
          const jobs = JSON.parse(ghCli(['run', 'view', String(run.databaseId), '--json', 'jobs'], { timeout: 15000 })).jobs ?? [];
          const failedJobs = jobs
            .filter(j => j.conclusion === 'failure')
            .map(j => ({
              job: j.name,
              steps: j.steps.filter(s => s.conclusion === 'failure').map(s => s.name),
            }));
          ciErrors.push({ name: run.name, branch: run.headBranch, url: run.url, failedJobs });
        } catch {
          ciErrors.push({ name: run.name, branch: run.headBranch, url: run.url, failedJobs: [] });
        }
      }
    } catch { /* best-effort */ }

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
      const allMilestones = listMilestones({ state: 'all' });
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
            details.push(`    → ${milestoneDocPath(m.title)}`);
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
        details.push(`  → ${milestoneDocPath(activeMilestone.title)}`);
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
