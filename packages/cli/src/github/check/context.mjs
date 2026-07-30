/**
 * github/check/context.mjs — Contexto da sessão de trabalho
 *
 * Comando: prismanage github check context
 *          prismanage github check context --agent-format
 *
 * Agrega em uma chamada:
 *   - Branch atual (ou `detached (master-fixo)` quando em detached HEAD)
 *   - PR aberto (número, título, draft/open, URL)
 *   - PRs prontos p/ merge (mergeable_state=clean) — oportunidade PARALELA no topo
 *   - Task(s) In Progress no board
 *   - Reviews classificadas por autor (bot/pr-reviewer/humano) e gravidade (bloqueante?)
 *   - Falhas de CI atribuídas à branch + flag stale (branch mergeada/deletada)
 *   - Idade do build em dist/
 *   - Todos os milestones do repositório (ativo destacado)
 *
 * As contagens vêm ANOTADAS com a interpretação ("é sinal ou ruído?") para que o
 * consumidor — humano OU o hook session-rehydrate que espelha esta saída — não
 * precise queimar calls extras só para triar (issue #27).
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
import { requireToken, listProjectItemsAsync, hasJournalMarker } from '../lib/github.mjs';
import { REPO_OWNER, REPO_NAME, repoPath } from '../lib/config.mjs';
import { getCurrentBranch } from '../lib/sh.mjs';
import { getAgentState } from '../../agent/lib/state.mjs';
import { normPath } from '../../agent/lib/paths.mjs';
import { execRESTAsync } from '../lib/transport/graphql.mjs';
import { getActiveMilestone, getActiveMilestoneDocPath, listMilestonesAsync, resolveMilestoneDocPath, milestoneSlug } from '../lib/milestones.mjs';
import { HEADER_RE } from '../sync/review.mjs';
import { issueRef, truncTitle, ageLabel } from '../lib/text.mjs';
import { parseJournalEntries } from '../lib/cycle.mjs';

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
    return ageLabel(stat.mtimeMs);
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

// ─── Classificação de gravidade (issue #27) ────────────────────────────────────
// Enriquecem as contagens cruas de reviews/CI com a interpretação ("é sinal ou
// ruído?") para que o consumidor — humano OU o hook session-rehydrate que espelha
// esta saída — não precise queimar calls extras para triar.

// A detecção do pr-reviewer reusa o HEADER_RE canônico de sync/review.mjs
// (importado acima): /^## 🔍 Review c(\d+) — (.+) — (approve|needs_fixes|reject)\b/.
// Grupo 2 = assinatura (persona/modelo, QUALQUER — não hardcode "pr-reviewer · opus"),
// grupo 3 = verdict. Assim personas e modelo config-overridável ainda são detectados.

/**
 * Nome amigável de um autor-bot a partir do login.
 * cloudflare-...[bot] → "Cloudflare"; github-actions[bot] → "GitHub Actions".
 * @param {string} login
 * @returns {string}
 */
export function friendlyBotName(login) {
  const l = (login ?? '').toLowerCase();
  if (l.includes('cloudflare')) return 'Cloudflare';
  if (l.includes('github-actions')) return 'GitHub Actions';
  if (l.includes('dependabot')) return 'Dependabot';
  if (l.includes('vercel')) return 'Vercel';
  return (login ?? 'bot').replace(/\[bot\]$/i, '');
}

/**
 * Classifica um review/comment por autor (bot | pr-reviewer | humano) e se é
 * bloqueante. Bloqueante = review CHANGES_REQUESTED ou pr-reviewer com verdict
 * needs_fixes/reject. Bots (deploy/CI) nunca bloqueiam por convenção.
 * @param {{ state?: string, body?: string, user?: { login?: string, type?: string } }} item
 * @returns {{ kind: 'bot'|'pr-reviewer'|'humano', blocking: boolean, botName: string|null }}
 */
export function classifyReview(item) {
  const login = item?.user?.login ?? '';
  const isBot = item?.user?.type === 'Bot' || /\[bot\]$/i.test(login);
  const reviewMatch = (item?.body ?? '').match(HEADER_RE);

  let kind = 'humano';
  if (reviewMatch) kind = 'pr-reviewer'; // qualquer comentário com header assinado é do reviewer
  else if (isBot) kind = 'bot';

  let blocking = false;
  if (item?.state === 'CHANGES_REQUESTED') blocking = true;
  if (reviewMatch) {
    const verdict = reviewMatch[3]; // approve | needs_fixes | reject (grupo 3 do HEADER_RE)
    if (verdict === 'needs_fixes' || verdict === 'reject') blocking = true;
    else if (verdict === 'approve') blocking = false;
  }
  if (kind === 'bot') blocking = false; // deploy/CI bots são não-bloqueantes

  return { kind, blocking, botName: kind === 'bot' ? friendlyBotName(login) : null };
}

/**
 * Sumariza reviews/comments classificados em uma linha legível com gravidade.
 * Ex.: "1 review (Cloudflare·não-bloq)" · "2 reviews (1 pr-reviewer ✗ · 1 humano)".
 * @param {Array<object>} items
 * @returns {{ label: string, blocking: boolean, count: number }}
 */
export function summarizeReviews(items) {
  const list = items ?? [];
  if (list.length === 0) return { label: 'sem reviews', blocking: false, count: 0 };

  const classified = list.map(classifyReview);
  const blocking = classified.some(c => c.blocking);
  const counts = { 'pr-reviewer': 0, humano: 0, bot: 0 };
  const botNames = new Set();
  for (const c of classified) {
    counts[c.kind]++;
    if (c.botName) botNames.add(c.botName);
  }

  // Prefixa a contagem só quando > 1 (evita "1 review (1 Cloudflare)" redundante).
  const pfx = (count) => (count > 1 ? `${count} ` : '');
  const parts = [];
  if (counts['pr-reviewer']) {
    const blk = classified.some(c => c.kind === 'pr-reviewer' && c.blocking);
    parts.push(`${pfx(counts['pr-reviewer'])}pr-reviewer${blk ? ' ✗' : ''}`);
  }
  if (counts.humano) parts.push(`${pfx(counts.humano)}humano${counts.humano > 1 ? 's' : ''}`);
  if (counts.bot) {
    const who = botNames.size === 1 ? [...botNames][0] : `bot${counts.bot > 1 ? 's' : ''}`;
    parts.push(`${pfx(counts.bot)}${who}·não-bloq`);
  }

  const n = list.length;
  return { label: `${n} ${n === 1 ? 'review' : 'reviews'} (${parts.join(' · ')})`, blocking, count: n };
}

/**
 * Anota falhas de CI com flag stale. Uma branch está "viva" se é a atual, a de
 * integração, ou tem PR aberto; qualquer outra é presumida mergeada/deletada.
 * @param {Array<{ name: string, branch: string, url: string }>} failedRuns
 * @param {Set<string>|Iterable<string>} liveBranches
 * @returns {Array<{ name: string, branch: string, url: string, stale: boolean }>}
 */
export function annotateCiErrors(failedRuns, liveBranches) {
  const live = liveBranches instanceof Set ? liveBranches : new Set(liveBranches ?? []);
  return (failedRuns ?? []).map(run => ({
    ...run,
    stale: !!run.branch && !live.has(run.branch),
  }));
}

/**
 * Resume as falhas de CI distinguindo reais de stale (branch mergeada/deletada).
 * Ex.: "3 CI err (stale)" · "1 CI err" · "1 CI err + 2 stale" · "CI ok".
 * @param {Array<{ stale?: boolean }>} ciErrors
 * @returns {string}
 */
export function ciSummaryLabel(ciErrors) {
  const list = ciErrors ?? [];
  if (list.length === 0) return 'CI ok';
  const stale = list.filter(e => e.stale).length;
  const real = list.length - stale;
  if (real === 0) return `${list.length} CI err (stale)`;
  if (stale === 0) return `${list.length} CI err`;
  return `${real} CI err + ${stale} stale`;
}

/**
 * mergeable_state === 'clean' → mergeable, checks verdes e sem review bloqueante.
 * @param {string|null|undefined} mergeableState
 * @returns {boolean}
 */
export function isMergeReadyState(mergeableState) {
  return mergeableState === 'clean';
}

/**
 * Rótulo compacto das tasks In Progress: até `cap` itens com título
 * truncado, excedente vira ` +N`. Vazio → 'sem task'.
 * Ex.: `#427 "UI admin de tarifas", #430 "…" +2`.
 * @param {Array<{ number?: number, title?: string }>} inProgress
 * @param {number} [cap=3]
 * @returns {string}
 */
export function summarizeTasksLabel(inProgress, cap = 3) {
  const list = inProgress ?? [];
  if (list.length === 0) return 'sem task';
  const shown = list.slice(0, cap).map((t) => (t.number ? issueRef(t.number, t.title) : truncTitle(t.title, 20)));
  const extra = list.length > cap ? ` +${list.length - cap}` : '';
  return shown.join(', ') + extra;
}

/**
 * Normaliza o `number` retornado por `listProjectItemsAsync`, que vem
 * PRÉ-FORMATADO (`"#31"` ou `"(draft)"`) — devolve int puro (REST paths e
 * `issueRef` montam o próprio `"#N"`; título `#31` continua correto).
 * @param {{ number?: string|number }} t
 * @returns {number|undefined}
 */
export function boardIssueNumber(t) {
  const n = Number(String(t?.number ?? '').replace(/^#/, ''));
  return Number.isFinite(n) ? n : undefined;
}

/**
 * Particiona itens In Progress do board pelo state CANÔNICO da issue (SFF-001).
 * Detecta drift: item marcado "In Progress" no board cuja issue está CLOSED.
 *
 * stateOf(n) → 'open' | 'closed' | 'unknown'. **unknown = fetch falhou ⇒ trata
 * como active** (fail-open: nunca acusa drift sem confirmação — evita falso
 * positivo que paralisaria o fluxo num_fetch_intermitente).
 *
 * @param {Array<{ number?: string|number, title?: string }>} items
 * @param {(n: number) => string} stateOf — resolve o state canônico pelo número
 * @returns {{ active: Array<object>, drift: Array<object> }}
 */
export function partitionBoardDrift(items, stateOf) {
  const active = [];
  const drift = [];
  for (const t of items ?? []) {
    const n = boardIssueNumber(t);
    (n && stateOf(n) === 'closed' ? drift : active).push(t);
  }
  return { active, drift };
}

/**
 * Formata a "última ação" a partir do PR mergeado mais recente e/ou da
 * última entrada do diário da issue In Progress — a mais RECENTE vence.
 * Entrada de diário sem hora assume 00:00Z (mesma convenção de lib/cycle.mjs).
 * Nenhuma fonte válida → null (caller omite do resumo).
 * @param {{ number:number, title:string, mergedAt:string }|null} mergedPr
 * @param {{ issue:{number:number,title:string}, entry:{date:string,time:string|null,stage:string} }|null} journal
 * @param {number} [nowMs=Date.now()]
 * @returns {string|null}  ex.: `PR #684 "fix(payments): GatewayConf…" merged 3h atrás`
 *                             `#683 "reconcile multi-gateway…" → review (diário) 5h atrás`
 */
export function formatLastAction(mergedPr, journal, nowMs = Date.now()) {
  const candidates = [];
  if (mergedPr?.mergedAt) {
    candidates.push({
      ts: new Date(mergedPr.mergedAt).getTime(),
      label: `PR ${issueRef(mergedPr.number, mergedPr.title)} merged`,
    });
  }
  const e = journal?.entry;
  if (e?.date) {
    candidates.push({
      ts: new Date(`${e.date}T${e.time ?? '00:00'}:00Z`).getTime(),
      label: `${issueRef(journal.issue.number, journal.issue.title)} → ${e.stage} (diário)`,
    });
  }
  const valid = candidates.filter((c) => Number.isFinite(c.ts));
  if (valid.length === 0) return null;
  valid.sort((a, b) => b.ts - a.ts);
  const age = ageLabel(valid[0].ts, nowMs);
  return age ? `${valid[0].label} ${age}` : valid[0].label;
}

export default {
  name: 'github-check-context',
  description: 'Contexto da sessão: branch, PR, board task, reviews pendentes, build age',
  severity: 'warn',
  when: ['manual'],
  supports_dry_run: false, // read-only — dry-run não se aplica

  async run({ log, paths, args, config }) {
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

    const [prResult, boardResult, milestonesResult, ciRunsResult, openPrsResult, lastMergedResult] = await Promise.allSettled([
      // Item 2: gh pr list → REST /pulls?head=owner:branch (zero spawn)
      (async () => {
        const prs = await execRESTAsync(
          `${repoPath('pulls')}?head=${REPO_OWNER}:${encodeURIComponent(branch)}&state=open&per_page=10`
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
          `${repoPath('actions', 'runs')}?branch=${encodeURIComponent(branch)}&per_page=30`,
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
      // Item 5 (issue #27): PRs abertos — alimenta stale-detection de CI (branch viva?)
      // e o scan de merge-ready. 1 página (per_page=20, paginate:false), zero spawn.
      (async () => {
        const list = await execRESTAsync(
          `${repoPath('pulls')}?state=open&per_page=20`,
          { paginate: false }
        );
        return (list ?? []).map(p => ({
          number: p.number,
          title: p.title,
          head: p.head?.ref ?? null,
          draft: p.draft ?? false,
        }));
      })(),
      // Item 6 (issue #31): último PR MERGEADO — fonte da "última ação".
      (async () => {
        const closed = await execRESTAsync(
          `${repoPath('pulls')}?state=closed&sort=updated&direction=desc&per_page=10`,
          { paginate: false }
        );
        const merged = (closed ?? []).filter((p) => p.merged_at);
        if (merged.length === 0) return null;
        merged.sort((a, b) => new Date(b.merged_at) - new Date(a.merged_at));
        return { number: merged[0].number, title: merged[0].title, mergedAt: merged[0].merged_at };
      })(),
    ]);

    let pr = prResult.status === 'fulfilled' ? prResult.value : null;
    const allBoardItems = boardResult.status === 'fulfilled' ? boardResult.value : [];
    const allMilestones = milestonesResult.status === 'fulfilled' ? milestonesResult.value : [];
    const failedRuns = ciRunsResult.status === 'fulfilled' ? ciRunsResult.value : [];
    const openPRs = openPrsResult.status === 'fulfilled' ? openPrsResult.value : [];
    const lastMergedPr = lastMergedResult.status === 'fulfilled' ? lastMergedResult.value : null;

    // Fallback: dir principal detached (modelo master-fixo) → getCurrentBranch()
    // devolve vazio e a busca por head=branch acima nunca acha PR nenhum, mesmo
    // havendo um PR aberto para a issue em que você está trabalhando — a seção
    // de PR sumia justamente quando o dir principal está no estado CORRETO do
    // modelo. Resolve pelo active_issue registrado nesta worktree
    // (issue-switch.mjs) cruzado com a branch dos PRs abertos já buscados
    // (item 5, openPRs) — zero round-trip extra.
    if (!pr && (!branch || branch.trim() === '' || branch === 'HEAD')) {
      try {
        const activeIssue = getAgentState({ paths }, normPath(paths.root))?.active_issue ?? null;
        const activeIssueNumber = activeIssue ? Number(String(activeIssue).replace(/^#+/, '')) : null;
        if (activeIssueNumber) {
          const candidates = openPRs.filter((p) => {
            const m = String(p.head ?? '').match(/[/-]issue-(\d+)(?:[-_]|$)/i);
            return m && Number(m[1]) === activeIssueNumber;
          });
          if (candidates.length === 1) {
            const c = candidates[0];
            pr = { number: c.number, title: c.title, url: `https://github.com/${repo}/pull/${c.number}`, isDraft: c.draft ?? false };
          }
        }
      } catch { /* best-effort — mesmo padrão do resto deste arquivo */ }
    }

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
            `${repoPath('issues')}?milestone=${activeMilestone.number}&state=open&per_page=100`
          );
          const openIssues = issues.filter(i => !i.pull_request);
          issuesAbertas = openIssues.length > 0
            ? openIssues.map(i => issueRef(i.number, i.title)).join(' · ')
            : 'nenhuma';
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
        const linked = inProgress.filter(i => boardIssueNumber(i) === Number(n));
        if (linked.length) inProgress = linked; // prioriza task vinculada
      }
    } catch { /* best-effort */ }

    // ── 2b. Drift de board (SFF-001): issue CLOSED mas "In Progress" no board. ─
    // Busca o state CANÔNICO de cada In Progress em paralelo (best-effort, zero
    // spawn extra — reaproveita execRESTAsync). Falha de fetch ⇒ 'unknown' ⇒ fica
    // em active (nunca acusa drift sem confirmação). regressão #95.
    const stateByNumber = new Map();
    await Promise.all(inProgress.map(async (t) => {
      const n = boardIssueNumber(t);
      if (!n) return;
      try {
        const data = await execRESTAsync(repoPath('issues', n), { paginate: false });
        stateByNumber.set(n, data?.[0]?.state ?? 'unknown');
      } catch { stateByNumber.set(n, 'unknown'); }
    }));
    const { active: activeInProgress, drift } = partitionBoardDrift(
      inProgress,
      (n) => stateByNumber.get(n) ?? 'unknown',
    );
    inProgress = activeInProgress;

    // ── 3. Reviews + 5. Jobs de CI em paralelo ────────────────────────────────

    // Branch viva = atual, integração, ou com PR aberto. Qualquer falha de CI em
    // OUTRA branch é presumida stale (mergeada/deletada) — o caso real que gerou
    // "3 CI erros" que eram branches já mergeadas (issue #27).
    const integrationBranch = config?.agents?.integrationBranch ?? 'master';
    const isDetached = !branch || branch.trim() === '' || branch === 'HEAD';
    const liveBranches = new Set(
      [branch, integrationBranch, 'master', ...openPRs.map(p => p.head)].filter(Boolean)
    );

    let reviewItems = [];
    let ciErrors = [];
    let mergeReady = [];
    let lastJournal = null;

    await Promise.all([
      // Item 4: gh pr view --json reviews,comments → 2 fetches REST paralelos (zero spawn)
      (async () => {
        if (!pr) return;
        try {
          const [reviewsData, commentsData] = await Promise.all([
            execRESTAsync(repoPath('pulls', pr.number, 'reviews')),
            execRESTAsync(repoPath('issues', pr.number, 'comments')),
          ]);
          // REST reviews: { state, body, submitted_at, user } — normaliza p/ classifyReview
          const reviews = (reviewsData ?? [])
            .filter(r => STATE_ICON[r.state] != null && r.body?.trim())
            .map(r => ({ state: r.state, body: r.body, user: r.user }));
          const comments = (commentsData ?? [])
            .filter(c => c.body?.trim())
            .map(c => ({ state: undefined, body: c.body, user: c.user }));
          reviewItems = [...reviews, ...comments];
        } catch { /* best-effort */ }
      })(),
      // CI: anota cada falha com a branch de origem + flag stale (issue #27).
      // Detalhe de jobs fica disponível via `gh run view <id>` manual se necessário.
      (async () => {
        ciErrors = annotateCiErrors(
          failedRuns.map(run => ({ name: run.name, branch: run.headBranch, url: run.url })),
          liveBranches
        );
      })(),
      // Merge-ready scan (issue #27): surfaça PRs prontos p/ merge como oportunidade
      // PARALELA — não só o → próximo LINEAR da fila. GET pulls/{n} p/ mergeable_state
      // (a lista não traz), cap 8, em paralelo, best-effort (unknown → ignorado).
      (async () => {
        // Exclui o PR da branch atual — já aparece na seção PR; aqui só oportunidades PARALELAS.
        const candidates = openPRs.filter(p => !p.draft && p.number !== pr?.number).slice(0, 8);
        const detailed = await Promise.all(candidates.map(async p => {
          try {
            const full = (await execRESTAsync(repoPath('pulls', p.number), { paginate: false }))?.[0];
            if (full && isMergeReadyState(full.mergeable_state)) {
              return { number: p.number, title: p.title, head: p.head };
            }
          } catch { /* best-effort */ }
          return null;
        }));
        mergeReady = detailed.filter(Boolean);
      })(),
      // Diário da issue In Progress (issue #31) — última entrada = último sync state/journal.
      (async () => {
        const target = inProgress[0];
        const targetNumber = boardIssueNumber(target);
        if (!targetNumber) return;
        try {
          const comments = await execRESTAsync(repoPath('issues', targetNumber, 'comments'));
          const journal = (comments ?? []).find((c) => hasJournalMarker(c.body));
          if (!journal) return;
          const entries = parseJournalEntries(journal.body);
          if (entries.length) {
            lastJournal = { issue: { number: targetNumber, title: target.title }, entry: entries[entries.length - 1] };
          }
        } catch { /* best-effort */ }
      })(),
    ]);

    const reviewSummary = summarizeReviews(reviewItems);

    // ── 4. Build age ──────────────────────────────────────────────────────────

    const age = buildAge(distDir);

    // ── Montar output ─────────────────────────────────────────────────────────

    const details = [];

    // Branch — em detached HEAD (modelo master-fixo) o campo vinha VAZIO (issue #27)
    details.push(`Branch: ${isDetached ? 'detached (master-fixo)' : branch}`);

    // PR
    if (pr) {
      const draftLabel = pr.isDraft ? ' [DRAFT]' : '';
      details.push(`PR #${pr.number}${draftLabel}: ${pr.title}`);
      details.push(`  ${pr.url}`);
    } else {
      details.push(`PR: nenhum aberto → prismanage github sync pr <substring> para criar`);
    }

    // Merge-ready (issue #27): oportunidade PARALELA no topo — PRs verdes esperando
    // merge que o → próximo LINEAR da fila esconderia.
    if (mergeReady.length) {
      details.push('');
      details.push(`▲ Pronto p/ merge (${mergeReady.length}) — oportunidade paralela:`);
      for (const p of mergeReady) {
        const title = truncTitle(p.title, 50);
        const q = p.title.trim().split(/\s+/).filter(Boolean).slice(0, 3).join(' ');
        details.push(`  • PR #${p.number} MERGEABLE ✓ checks verdes — ${title}`);
        details.push(`    → prismanage github sync done "${q}"`);
      }
    }

    // Board
    if (inProgress.length) {
      details.push('');
      for (const t of inProgress) {
        const tNum = boardIssueNumber(t);
        const num = tNum ? `#${tNum} ` : '';
        details.push(`Board: [In Progress] ${num}${t.title}`);
      }
    } else {
      details.push(`Board: nenhuma task In Progress`);
    }

    // Board drift (SFF-001): items CLOSED ainda marcados "In Progress" no board.
    if (drift.length) {
      for (const t of drift) {
        const tNum = boardIssueNumber(t);
        const num = tNum ? `#${tNum} ` : '';
        details.push(`⚠ Board drift: ${num}${t.title} está CLOSED mas In Progress no board → prismanage github sync reconcile --closed-issues`);
      }
    }

    const lastAction = formatLastAction(lastMergedPr, lastJournal);
    details.push('');
    details.push(`Última ação: ${lastAction ?? 'indisponível (sem PR mergeado nem entrada de diário)'}`);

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

    // Reviews — classificadas por autor (bot/pr-reviewer/humano) e gravidade (issue #27)
    details.push('');
    if (!pr) {
      details.push('Reviews: N/A (sem PR)');
    } else if (reviewSummary.count === 0) {
      details.push('Reviews: nenhuma pendente');
    } else {
      const blk = reviewSummary.blocking ? ' ✗ BLOQUEANTE → prismanage github check reviews' : '';
      details.push(`Reviews: ${reviewSummary.label}${blk}`);
    }

    // Build
    details.push('');
    if (age) {
      details.push(`Build: dist/ gerado ${age}`);
    } else {
      details.push(`Build: dist/ não encontrado → prismanage build run full`);
    }

    // CI — cada falha atribuída à branch + flag stale (branch mergeada/deletada) (issue #27)
    details.push('');
    if (ciErrors.length === 0) {
      details.push('CI: sem erros recentes');
    } else {
      for (const run of ciErrors) {
        const staleTag = run.stale ? ' [stale: branch mergeada/deletada]' : '';
        details.push(`CI ✗ [${run.branch || '—'}] ${run.name}${staleTag}`);
        details.push(`  ${run.url}`);
      }
    }

    // ── Mensagem de resumo ────────────────────────────────────────────────────

    const branchLabel = isDetached ? 'detached' : branch;
    const prLabel = pr ? `PR #${pr.number}` : 'sem PR';
    const taskLabel = summarizeTasksLabel(
      inProgress.map((t) => ({ number: boardIssueNumber(t), title: t.title })),
    );
    const reviewLabel = reviewSummary.label; // já traz gravidade (bot/pr-reviewer/humano)
    const buildLabel = age ? `build ${age}` : 'sem build';
    const ciLabel = ciSummaryLabel(ciErrors); // distingue reais de stale

    // Recomendação de ação PARALELA no topo do resumo (issue #27): o session-rehydrate
    // espelha esta mensagem, então PRs prontos p/ merge viram a 1ª coisa que o agente vê.
    const parts = [branchLabel, prLabel, taskLabel, reviewLabel, buildLabel, ciLabel];
    if (lastAction) parts.push(`últ. ação: ${lastAction}`);
    if (drift.length) parts.push(`${drift.length} drift board`);
    if (mergeReady.length) {
      const shown = mergeReady.slice(0, 3).map((p) => issueRef(p.number, p.title, 30)).join(', ');
      const extra = mergeReady.length > 3 ? ` +${mergeReady.length - 3}` : '';
      parts.unshift(`▲ ${mergeReady.length} pronto p/ merge (${shown}${extra})`);
    }

    return {
      ok: true,
      message: parts.join(' · '),
      details,
    };
  },
};
