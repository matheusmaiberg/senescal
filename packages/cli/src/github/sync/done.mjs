/**
 * github/sync/done.mjs — Merge do PR e finalização da task
 *
 * Comando: senescal github sync done <#PR | #issue | substring>
 *
 * Fluxo:
 *   1. Resolve o PR alvo: número de PR direto, número de ISSUE (resolve issue→PR
 *      pelo vínculo determinístico — issue #186), substring do título, ou a
 *      branch atual como fallback.
 *   2. Valida: PR aberto, mergeable, sem CHANGES_REQUESTED e CI classificado
 *      (green merge; failed/pending bloqueiam; CI indisponível por infra/billing
 *      ou rollup vazio exigem `--admin` explícito — nunca merge cego). Ver #187.
 *   3. Faz merge normal (--merge, delete branch; +`--admin` sob override) — squash não é permitido
 *   4. Sincroniza master (fetch + ff-only se seguro)
 *   5. Move issue vinculada para "Done"
 *
 * Política do repo: squash merge não permitido; usar --merge --delete-branch.
 */

import { requireToken, findPR, execGraphQL } from '../lib/github.mjs';
import { ghCli, getCurrentBranch } from '../lib/sh.mjs';
import { git, gitConfig, isWorktree, isBranchCheckedOut, detachAtRef } from '../../lib/git.mjs';
import { classifyPRAction } from '../lib/sync-helpers.mjs';
import { reconcileMergedPR, explicitLinkedIssues } from '../lib/reconcile.mjs';
import { scanDiffForConflictMarkers } from '../lib/conflict-markers.mjs';
import { REPO_OWNER, REPO_NAME } from '../lib/config.mjs';
// #308: fonte única do detach/re-attach da worktree IDE. `gh pr merge` é API
// do GitHub (NÃO executa `git merge` local), então os hooks git pre-merge-commit
// / post-merge NUNCA disparam neste fluxo — precisamos chamar explicitamente.
// Os hooks standalone (hooks/pre-merge-ide.mjs, post-merge-ide.mjs) continuam
// úteis APENAS para quem faz `git merge` local manual (feature complementar).
import { preMergeDetach, postMergeReattach } from '../../agent/sync/ide-merge-hooks.mjs';
import {
  parseIssueWorktreeName,
  worktreeStatus,
  listWorktrees as listAgentWorktrees,
  unlinkNodeModulesLinks,
  git as agentGit,
} from '../../agent/lib/worktree.mjs';

function getPRStatus(prNumber) {
  const raw = ghCli([
    'pr', 'view', String(prNumber),
    '--json', 'number,title,state,mergeStateStatus,mergeable,reviewDecision,statusCheckRollup,headRefName',
  ]);
  return JSON.parse(raw);
}

export function validatePR(pr, status, opts = {}) {
  // #187: `--admin` é o override explícito do humano — permite mergear quando o
  // CI está INDISPONÍVEL (infra/billing) ou SEM SINAL (rollup vazio). Nunca
  // afrouxa failed/pending-normal nem o gate de docs verde.
  const admin = opts.admin === true;

  // CASO 4: aceita PR OPEN (vai mergear) ou MERGED (já mergeado por
  // workflow/app — pula o merge e faz só o reconcile pós-merge).
  const action = classifyPRAction(status.state);
  if (!action.ok) {
    return { ok: false, message: `PR #${pr.number}: ${action.message}` };
  }

  // Validações de merge só se aplicam quando vamos mergear (OPEN).
  if (action.action === 'merge') {
    if (status.mergeable === 'CONFLICTING') {
      return { ok: false, message: `PR #${pr.number} tem conflitos de merge` };
    }
    if (status.reviewDecision === 'CHANGES_REQUESTED') {
      return { ok: false, message: `PR #${pr.number} tem review com CHANGES REQUESTED` };
    }

    const checks = status.statusCheckRollup ?? [];

    // Gate específico de docs: se houver um check com nome/contexto contendo
    // "docs", ele deve estar verde. Degrada graciosamente se não houver.
    const docsCheck = checks.find((c) => /docs/i.test(c.name || c.context || ''));
    if (docsCheck) {
      const docsName = docsCheck.name || docsCheck.context || 'docs gate';
      if (docsCheck.state === 'FAILURE' || docsCheck.conclusion === 'FAILURE') {
        return { ok: false, message: `PR #${pr.number}: ${docsName} falhou` };
      }
      if (docsCheck.state === 'PENDING' || docsCheck.conclusion === 'PENDING') {
        return { ok: false, message: `PR #${pr.number}: ${docsName} ainda pendente` };
      }
    }

    // Classificação geral dos checks (#187): distingue infra-indisponível e
    // rollup-vazio de failed/pending-normal. Substitui os filtros ad-hoc antigos.
    const cls = classifyChecks(checks);

    if (cls.state === 'failed') {
      return { ok: false, message: `PR #${pr.number} tem checks falhando: ${cls.offenders.join(', ')}` };
    }
    if (cls.state === 'pending') {
      return { ok: false, message: `PR #${pr.number} aguardando checks: ${cls.offenders.join(', ')}` };
    }
    if (cls.state === 'unavailable') {
      // CI indisponível por infra/billing (STARTUP_FAILURE/ACTION_REQUIRED/ERROR):
      // NÃO trava eterno. Sem --admin: erro com dica; com --admin: merge manual.
      if (!admin) {
        return {
          ok: false,
          message: `PR #${pr.number}: CI indisponível (infra/billing) — checks presos: ${cls.offenders.join(', ')}`,
          fix_hint: `CI indisponível: rode senescal github sync done ${pr.number} --admin (override manual)`,
        };
      }
      return { ok: true, action: action.action, admin: true };
    }
    if (cls.state === 'no-signal') {
      // Rollup vazio: "sem check" NÃO é "aprovado". Nunca mergeia em silêncio.
      if (!admin) {
        return {
          ok: false,
          message: `PR #${pr.number}: nenhum check reportado (rollup vazio) — "sem check" não é "aprovado"`,
          fix_hint: `Sem sinal de CI: rode senescal github sync done ${pr.number} --admin (merge sob sua responsabilidade)`,
        };
      }
      return { ok: true, action: action.action, admin: true };
    }
    // cls.state === 'green' → segue para o return ok normal abaixo.
  }

  return { ok: true, action: action.action };
}

/**
 * Camada 2: escaneia o diff do PR por marcadores de conflito NÃO-resolvidos antes
 * do merge. Defesa em profundidade — `mergeable` do GitHub não pega marcadores
 * commitados como texto (regressão #102→#107). Fail-open: se o diff estiver
 * indisponível (offline/timeout), NÃO bloqueia — a Camada 1 (pre-commit) já é o
 * gate duro na origem; aqui só avisamos.
 */
function checkPRConflictMarkers(prNumber) {
  let diff;
  try {
    diff = ghCli(['pr', 'diff', String(prNumber)]);
  } catch (err) {
    return { ok: true, skipped: true, message: `scan de marcadores pulado (diff indisponível): ${String(err.message || err).split('\n')[0]}` };
  }
  const hits = scanDiffForConflictMarkers(diff);
  if (hits.length) {
    const where = hits.slice(0, 5).map((h) => `diff:${h.line}`).join(', ');
    return { ok: false, message: `PR #${prNumber} introduz marcadores de conflito não-resolvidos (${hits.length} ocorr.: ${where})` };
  }
  return { ok: true };
}

// ─── Resolução <N> = issue OU PR (issue #186) ────────────────────────────────
//
// `sync done <N>` historicamente tratava TODO <N> como número de PR. Como issue
// e PR compartilham o MESMO espaço de numeração no GitHub (um número é OU issue
// OU PR, nunca ambos), passar o número da ISSUE — o identificador que o agente
// tem em mãos vindo de queue/start — fazia o `gh pr view N` falhar e o comando
// desistia com "PR não encontrado". Aqui resolvemos issue→PR de forma
// DETERMINÍSTICA, reusando o inverso de explicitLinkedIssues (reconcile.mjs):
// dado #N que NÃO é PR, o PR alvo é o que fecha a issue #N (closingIssuesReferences)
// ou cuja branch casa issue-N. Sem fuzzy por título (D-07/SFF-010).

/**
 * @typedef {object} PrLike
 * @property {number} number
 * @property {string} [title]
 * @property {string} [headRefName]
 * @property {string} [state]
 * @property {Array<{ number?: number }>} [closingIssuesReferences]
 */

/**
 * @typedef {object} PrRefResolution
 * @property {'pr'|'issue'|'ambiguous'|'not-found'} status
 * @property {number} [prNumber]     — PR a operar (status 'pr' | 'issue')
 * @property {PrLike}  [pr]          — dados do PR resolvido (status 'pr' | 'issue')
 * @property {number}  [issueNumber] — issue de origem (status 'issue' | 'ambiguous' | 'not-found')
 * @property {PrLike[]} [candidates] — PRs vinculados quando 'ambiguous'
 */

function assertPositiveInt(value, name) {
  if (!Number.isInteger(value) || value <= 0) {
    throw new Error(`${name} deve ser inteiro > 0 (recebido: ${JSON.stringify(value)})`);
  }
}

/**
 * Entre PRs candidatos, os que fecham a issue #N — inverso PURO de
 * explicitLinkedIssues (closingIssuesReferences contém #N OU branch casa
 * issue-N). Zero rede. A PRECISÃO vem do próprio explicitLinkedIssues (regex
 * exata issue-(\d+), precedência closingRefs→branch); o recall depende do
 * conjunto candidato passado pelo caller. Dedupe por número, ordem de entrada.
 *
 * `forceClose: true` — este é o locator issue→PR (não o gate de fechamento por
 * keyword do corpo de #188): os candidatos aqui não trazem `body`, então o
 * branch-fallback precisa continuar cego para preservar a resolução <N>=issue
 * já coberta pelos testes de sync-done-resolve-pr (issue #186).
 * @param {number} issueNumber
 * @param {PrLike[]} candidates
 * @returns {PrLike[]}
 */
export function prsClosingIssue(issueNumber, candidates) {
  assertPositiveInt(issueNumber, 'issueNumber');
  const out = [];
  for (const pr of candidates ?? []) {
    const links = explicitLinkedIssues({
      closingRefs: pr?.closingIssuesReferences,
      headRefName: pr?.headRefName,
      forceClose: true,
    });
    if (links.includes(issueNumber) && !out.some((p) => p.number === pr.number)) {
      out.push(pr);
    }
  }
  return out;
}

/**
 * Resolve <N> (número de ISSUE ou de PR) para o PR a operar. Determinístico:
 *   - N é PR (aberto/fechado/merged)       → { status:'pr',        prNumber:N }
 *   - N é issue com exatamente 1 PR ligado → { status:'issue',     prNumber:M, issueNumber:N }
 *   - N é issue com 2+ PRs ligados         → { status:'ambiguous', issueNumber:N, candidates }
 *   - N não é PR nem issue-com-PR          → { status:'not-found', issueNumber:N }
 *
 * Issue e PR compartilham o MESMO espaço de numeração. Logo, se viewPr(N) acha
 * um PR, N É um PR — encerra e preserva EXATAMENTE o caminho legado. Só quando N
 * NÃO é PR tentamos o vínculo issue→PR.
 *
 * Seam de teste (`deps`): injeta os dois lookups de rede; produção usa gh/GraphQL.
 * @param {number} n — inteiro > 0 (o caller já validou o formato #?\d+)
 * @param {{ viewPr: (n:number) => (PrLike|null), listPrsForIssue: (n:number) => PrLike[] }} deps
 * @returns {PrRefResolution}
 */
export function resolvePrForRef(n, deps) {
  assertPositiveInt(n, 'n');
  const asPr = deps.viewPr(n);
  if (asPr) return { status: 'pr', prNumber: asPr.number, pr: asPr };

  const linked = prsClosingIssue(n, deps.listPrsForIssue(n));
  if (linked.length === 1) {
    return { status: 'issue', prNumber: linked[0].number, pr: linked[0], issueNumber: n };
  }
  if (linked.length > 1) {
    return { status: 'ambiguous', issueNumber: n, candidates: linked };
  }
  return { status: 'not-found', issueNumber: n };
}

/**
 * Lookup de rede: `gh pr view N` → PrLike, ou null se N não for um PR. Qualquer
 * falha (N é issue, inexistente, offline) vira null — o resolver então tenta o
 * caminho issue→PR. Preserva o mesmo `gh pr view` que o caminho legado usava.
 * @param {number} n
 * @param {string} repoRoot
 * @returns {PrLike|null}
 */
function viewPrNetwork(n, repoRoot) {
  try {
    const d = JSON.parse(
      ghCli(['pr', 'view', String(n), '--json', 'number,title,headRefName,state'], { cwd: repoRoot }),
    );
    return { number: d.number, title: d.title, headRefName: d.headRefName, state: d.state };
  } catch {
    return null;
  }
}

/**
 * Lookup de rede: PRs que fecham a issue #N, via o inverso ESTRUTURAL do GitHub
 * (`issue.closedByPullRequestsReferences`) — determinístico, cobre "Closes #N"
 * no body/commits e PRs já merged (includeClosedPrs). Marca closingIssuesReferences
 * com a própria issue para o filtro puro prsClosingIssue confirmar o vínculo.
 * Best-effort: issue inexistente/rede/schema → [] (o resolver degrada p/ not-found).
 * @param {number} n
 * @returns {PrLike[]}
 */
function listPrsForIssueNetwork(n) {
  const query = `
    query($owner: String!, $name: String!, $number: Int!) {
      repository(owner: $owner, name: $name) {
        issue(number: $number) {
          closedByPullRequestsReferences(first: 20, includeClosedPrs: true) {
            nodes { number title headRefName state }
          }
        }
      }
    }`;
  let data;
  try {
    data = execGraphQL(query, { owner: REPO_OWNER, name: REPO_NAME, number: n });
  } catch {
    return [];
  }
  // execGraphQL devolve o envelope { data: {...} } (ver queries.mjs) — daí o `.data.data`.
  const nodes = data?.data?.repository?.issue?.closedByPullRequestsReferences?.nodes ?? [];
  return nodes.map((node) => ({
    number: node.number,
    title: node.title,
    headRefName: node.headRefName,
    state: node.state,
    closingIssuesReferences: [{ number: n }],
  }));
}

// ─── Classificação de checks de CI (issue #187) ──────────────────────────────
//
// Dois lados do MESMO buraco vinham de não distinguir "check indisponível por
// infra/billing" de "check que rodou e falhou/está na fila":
//   1. Actions desligado (billing/infra) deixa o check preso em PENDING →
//      sync done travava ETERNO e o agente caía para `gh pr merge --admin` cru.
//   2. Rollup VAZIO ([]) passava por validatePR e o PR mergeava sem NENHUM
//      sinal de CI — "sem check" não é "aprovado".
// classifyChecks separa esses estados; validatePR decide (com/sem --admin).

/**
 * @typedef {object} ChecksClassification
 * @property {'green'|'failed'|'pending'|'unavailable'|'no-signal'} state
 * @property {string[]} offenders — nomes dos checks que motivam o estado
 *   (vazio para green/no-signal)
 */

/**
 * Categoriza UM item do statusCheckRollup. Aceita CheckRun (status/conclusion)
 * e StatusContext (state). Determinística, pura.
 * @param {object} c
 * @returns {'success'|'failed'|'pending'|'unavailable'}
 */
function categorizeCheck(c) {
  const conclusion = String(c?.conclusion ?? '').toUpperCase();
  const state = String(c?.state ?? '').toUpperCase();

  // Infra/billing indisponível: o workflow não conseguiu iniciar/rodar. NÃO é
  // "falhou o teste" nem "fila normal" — exige override manual, não espera eterna.
  if (conclusion === 'STARTUP_FAILURE' || conclusion === 'ACTION_REQUIRED' || conclusion === 'STALE' || state === 'ERROR') {
    return 'unavailable';
  }
  // Falha real: rodou e falhou (ou cancelou/expirou) — bloqueia, resolve-se.
  if (conclusion === 'FAILURE' || conclusion === 'TIMED_OUT' || conclusion === 'CANCELLED' || state === 'FAILURE') {
    return 'failed';
  }
  // Sucesso (NEUTRAL/SKIPPED não bloqueiam).
  if (conclusion === 'SUCCESS' || conclusion === 'NEUTRAL' || conclusion === 'SKIPPED' || state === 'SUCCESS') {
    return 'success';
  }
  // Resto: QUEUED/IN_PROGRESS/WAITING/REQUESTED, state PENDING/EXPECTED, conclusion vazia.
  return 'pending';
}

function checkName(c) {
  return c?.name || c?.context || 'check';
}

/**
 * Classifica o statusCheckRollup inteiro em UM estado determinístico.
 * Precedência: failed > unavailable > pending > green. Rollup VAZIO → no-signal
 * (sem sinal de CI — nunca tratado como aprovado). Pura, sem rede.
 * @param {Array<object>} rollup
 * @returns {ChecksClassification}
 */
export function classifyChecks(rollup) {
  if (!Array.isArray(rollup)) {
    throw new Error(`classifyChecks: rollup deve ser array (recebido: ${JSON.stringify(rollup)})`);
  }
  if (rollup.length === 0) return { state: 'no-signal', offenders: [] };

  const cats = rollup.map(categorizeCheck);
  const pick = (cat) => rollup.filter((_, i) => cats[i] === cat).map(checkName);

  if (cats.includes('failed')) return { state: 'failed', offenders: pick('failed') };
  if (cats.includes('unavailable')) return { state: 'unavailable', offenders: pick('unavailable') };
  if (cats.includes('pending')) return { state: 'pending', offenders: pick('pending') };
  return { state: 'green', offenders: [] };
}

// ─── Delete-branch honesto em worktree (falha sync-done-delete-branch-worktree) ─
//
// `gh pr merge --delete-branch` mente quando a branch head está com checkout
// numa worktree (Windows): o delete LOCAL é recusado e o remoto é abortado
// junto, mas o relatório seguia dizendo "merged (--merge, delete-branch)".
// planBranchDeletion decide sem mentir; buildDeleteRefArgs deleta o remoto à
// parte via REST quando o delete local foi pulado.

/**
 * Decide COMO deletar a branch head após o merge, sem mentir no relatório.
 * Puro (sem rede): recebe se a branch está com checkout em alguma worktree e os
 * PRs-filho abertos que a usam como base.
 *
 *  - Não bloqueada          → `gh pr merge --delete-branch` (legado: gh apaga
 *                             local + remoto).
 *  - Bloqueada, sem filhos  → merge SEM --delete-branch; deleta o remoto via
 *                             REST; preserva a local (em uso por worktree).
 *  - Bloqueada, com filhos  → merge SEM --delete-branch; NÃO deleta o remoto
 *                             (PRs-filho o usam como base — retargete-os antes);
 *                             preserva a local.
 *
 * @param {{ headBranchCheckedOut: boolean, openChildPRs?: Array<{number:number}> }} input
 * @returns {{ useGhDeleteFlag: boolean, deleteRemoteViaRest: boolean,
 *             keepLocal: boolean, childCount: number }}
 */
export function planBranchDeletion({ headBranchCheckedOut, openChildPRs = [] } = {}) {
  const childCount = Array.isArray(openChildPRs) ? openChildPRs.length : 0;
  if (!headBranchCheckedOut) {
    return { useGhDeleteFlag: true, deleteRemoteViaRest: false, keepLocal: false, childCount: 0 };
  }
  if (childCount > 0) {
    return { useGhDeleteFlag: false, deleteRemoteViaRest: false, keepLocal: true, childCount };
  }
  return { useGhDeleteFlag: false, deleteRemoteViaRest: true, keepLocal: true, childCount: 0 };
}

/**
 * Args do `gh api` p/ deletar o ref remoto da branch. Puro. (Windows: com a
 * branch em checkout numa worktree, `gh pr merge --delete-branch` falha no
 * delete LOCAL e aborta o remoto junto — por isso deletamos o remoto à parte.)
 * @returns {string[]}
 */
export function buildDeleteRefArgs(owner, name, branch) {
  return ['api', `repos/${owner}/${name}/git/refs/heads/${branch}`, '-X', 'DELETE'];
}

/**
 * Extrai o número da issue a partir do nome da branch do PR.
 * Aceita (no basename, com ou sem prefixo `<tipo>/`): i<N>-<slug> e i<N>
 * (novo, via parseIssueWorktreeName), issue-<N> puro e issue-<N>-<sufixo>/
 * issue-<N>_<sufixo> (legacy, ex.: feat/issue-42-fix — antes só o puro casava).
 * Pura — zero I/O, 100% testável.
 * @param {string} branchName
 * @returns {number|null}
 */
export function extractIssueNumberFromBranch(branchName) {
  if (!branchName) return null;
  const base = String(branchName).split('/').pop() ?? '';
  // Novo (i<N>[-slug]) e legacy puro (issue-<N>): parser único de worktree.
  const parsed = parseIssueWorktreeName(base);
  if (parsed !== null) return parsed;
  // Legacy com sufixo descritivo no basename: issue-<N>-<sufixo> / _<sufixo>.
  const legacyMatch = base.match(/^issue-(\d+)(?:[-_].+)?$/i);
  return legacyMatch ? Number(legacyMatch[1]) : null;
}

// ── Cleanup automático de worktree de issue (#327) ────────────────────────────
// Após merge bem-sucedido, busca a worktree que corresponde à issue (padrão
// novo `i<N>-<slug>` ou legacy `issue-<N>`). Se encontrada e árvore limpa:
// remove worktree + deleta branch local. Se árvore suja: avisa e não remove.
// Flag `--no-cleanup` pula a remoção (mantém worktree para debug).

/**
 * Encontra a worktree correspondente a uma issue (padrão novo `i<N>-*` ou
 * legacy `issue-<N>`). Busca em todas as worktrees do repo (worktrees/ e
 * .claude/worktrees/). Retorna a primeira que casar, ou null.
 * Pura sobre listWorktrees — zero I/O adicional.
 * @param {object} ctx
 * @param {number} issueNumber
 * @returns {{ name: string, path: string, branch: string|null }|null}
 */
export function findIssueWorktreesIn(worktrees, issueNumber) {
  const list = Array.isArray(worktrees) ? worktrees : [];
  const out = [];
  list.forEach((wt, idx) => {
    if (idx === 0) return; // 1ª entrada do `git worktree list` é a PRINCIPAL — nunca alvo de cleanup
    if (!wt?.path) return;
    const dirName = String(wt.path).split(/[\\/]/).pop();
    // extractIssueNumberFromBranch (não só parseIssueWorktreeName): cobre o
    // legacy COM sufixo (`agent/issue-<N>-fix`, `feat/issue-<N>-x`) que o
    // parser de nome puro rejeita — eram worktrees órfãs para sempre.
    if (
      extractIssueNumberFromBranch(dirName) === issueNumber
      || (wt.branch && extractIssueNumberFromBranch(wt.branch) === issueNumber)
    ) {
      out.push({ name: dirName, path: wt.path, branch: wt.branch ?? null });
    }
  });
  return out;
}

export function findIssueWorktree(ctx, issueNumber) {
  return findIssueWorktreesIn(listAgentWorktrees(ctx), issueNumber)[0] ?? null;
}

/**
 * Cleanup automático de worktree de issue após merge. Remove a worktree +
 * branch local se a árvore estiver limpa. Se suja: avisa e não remove.
 *
 * Retorna um objeto descrevendo o que foi feito (para o payload do comando).
 * @param {object} ctx
 * @param {number} issueNumber
 * @returns {{ removed: boolean, message: string, worktreePath?: string }}
 */
export function cleanupIssueWorktree(ctx, issueNumber) {
  const { log } = ctx;
  // TODAS as worktrees da issue: duplicadas de naming (ex.: `i<N>-slug` do
  // github sync start + `issue-<N>` do agent sync start) não podem deixar a
  // segunda órfã para sempre só porque a primeira casou antes na lista.
  const wts = findIssueWorktreesIn(listAgentWorktrees(ctx), issueNumber);
  if (!wts.length) {
    return { removed: false, message: `Nenhuma worktree encontrada para a issue #${issueNumber}` };
  }

  const messages = [];
  let anyRemoved = false;
  let firstRemovedPath = null;
  for (const wt of wts) {
    // Verifica se a árvore está limpa
    const status = worktreeStatus(ctx, wt.path);
    if (!status.exists) {
      messages.push(`Worktree ${wt.name} já foi removida`);
      continue;
    }
    if (!status.clean) {
      const warn = `Worktree ${wt.name} tem mudanças não-commitadas (${status.staged} staged, ${status.modified} modified, ${status.untracked} untracked) — não removida`;
      log.warn(warn);
      messages.push(warn);
      continue;
    }

    // Desvincula node_modules ANTES de remover (data-loss guard — ver worktree.mjs)
    const unlinked = unlinkNodeModulesLinks(wt.path);
    if (unlinked.length) {
      log.info(`node_modules desvinculado (junction) antes de remover: ${unlinked.map((r) => r || '.').join(', ')}`);
    }

    // Remove a worktree
    const rmResult = agentGit(['worktree', 'remove', wt.path], { cwd: ctx.paths.root, allowFail: true });
    if (!rmResult.ok) {
      messages.push(`Falha ao remover worktree ${wt.name}: ${rmResult.stderr}`);
      continue;
    }
    agentGit(['worktree', 'prune'], { cwd: ctx.paths.root, allowFail: true });
    anyRemoved = true;
    firstRemovedPath ??= wt.path;

    const actions = [`worktree removida: ${wt.path}`];
    // Deleta a branch local COMPLETA (`agent/issue-<N>`, `feat/issue-<N>-x`):
    // usar só o basename apagava a branch ERRADA (uma homônima
    // `issue-<N>`) ou nenhuma — a ref real é `refs/heads/<branch>` inteira.
    if (wt.branch) {
      const branchExists = agentGit(['show-ref', '--verify', '--quiet', `refs/heads/${wt.branch}`], {
        cwd: ctx.paths.root, allowFail: true,
      }).ok;
      if (branchExists) {
        const branchRm = agentGit(['branch', '-d', wt.branch], { cwd: ctx.paths.root, allowFail: true });
        actions.push(branchRm.ok
          ? `branch apagada: ${wt.branch}`
          : `branch local ${wt.branch} preservada (delete falhou: ${branchRm.stderr || branchRm.stdout})`);
      }
    }
    messages.push(actions.join('; '));
  }

  return { removed: anyRemoved, message: messages.join('; '), worktreePath: firstRemovedPath ?? wts[0].path };
}

/**
 * Interpreta `--no-cleanup`: a flag está em BOOLEAN_FLAGS (lib/args.mjs)
 * desde a correção da raiz — `sync done --no-cleanup 473` dá flag `true` e
 * posicional `['473']`. A tolerância abaixo cobre ctx programático legado
 * (parser antigo consumia o posicional como valor da flag): valor
 * não-booleano é devolvido como `consumed` para o caller recuperar o
 * posicional engolido. Pura.
 * @param {Record<string, unknown>|undefined|null} flags
 * @returns {{ skip: boolean, consumed: string|null }}
 */
export function parseNoCleanupFlag(flags) {
  const v = flags?.['no-cleanup'];
  if (v === undefined || v === null || v === false || v === 'false') return { skip: false, consumed: null };
  if (v === true || v === 'true') return { skip: true, consumed: null };
  return { skip: true, consumed: String(v) };
}

/**
 * Linha de detalhe do cleanup no dry-run do `sync done` (a promessa do
 * dry-run deve incluir o que o run real fará). Pura.
 * @param {{ noCleanup: boolean, headRefName?: string|null }} args
 * @returns {string|null}
 */
export function buildCleanupDryRunDetail({ noCleanup, headRefName } = {}) {
  if (noCleanup) return 'Cleanup: pulado (--no-cleanup)';
  const n = extractIssueNumberFromBranch(headRefName);
  return n ? `Cleanup: removeria a worktree da issue #${n} ao final (se limpa)` : null;
}

export default {
  name: 'github-sync-done',
  description: 'Merge do PR (--merge, delete branch), sincroniza master e move issue para Done',
  when: ['manual'],
  supports_dry_run: true,

  async run(ctx) {
    const { log, paths, args } = ctx;
    const { dryRun } = args;
    // #187: override manual — mergeia mesmo com CI indisponível/sem sinal.
    const admin = args.flags?.admin === true;
    // #188: `--closes` força o branch-fallback cego (issue-N sem keyword no
    // corpo); `--no-close` suprime mesmo com keyword no corpo. Default
    // (nenhuma flag): gated pela keyword de fechamento no corpo do PR.
    const forceClose = args.flags?.closes === true
      ? true
      : args.flags?.['no-close'] === true
        ? false
        : undefined;
    // #327: cleanup automático de worktree de issue após merge.
    // `--no-cleanup` pula a remoção (mantém worktree para debug). A flag é
    // boolean no parser (não consome o posicional); parseNoCleanupFlag
    // tolera ctx legado em que ela era consumida como valor.
    const noCleanupFlag = parseNoCleanupFlag(args.flags);
    const noCleanup = noCleanupFlag.skip;

    const titleQuery = args.positional[0] ?? noCleanupFlag.consumed ?? undefined;
    const repoRoot = paths.root;

    // Branch de integração (sincronizada após o merge); default 'master'.
    const integ = ctx.config?.agents?.integrationBranch ?? 'master';

    const auth = requireToken();
    if (!auth.ok) {
      return { ok: false, message: auth.error, fix_hint: 'Execute: gh auth login' };
    }

    // Encontrar PR — aceita número de PR direto, número de ISSUE (resolve
    // issue→PR pelo vínculo determinístico — issue #186), substring (open ->
    // merged) ou branch. CASO 4: PR já mergeado por workflow/app é processável.
    let pr = null;
    let searchHint = '';
    const numMatch = titleQuery ? String(titleQuery).match(/^#?(\d+)$/) : null;

    if (numMatch) {
      const n = Number(numMatch[1]);
      log.info(`Resolvendo #${n} (issue ou PR)...`);
      const resolution = resolvePrForRef(n, {
        viewPr: (num) => viewPrNetwork(num, repoRoot),
        listPrsForIssue: (num) => listPrsForIssueNetwork(num),
      });
      if (resolution.status === 'pr' || resolution.status === 'issue') {
        pr = { number: resolution.pr.number, title: resolution.pr.title, headRefName: resolution.pr.headRefName };
        if (resolution.status === 'issue') {
          log.info(`#${n} é uma issue; PR vinculado resolvido: #${pr.number}`);
        }
      } else if (resolution.status === 'ambiguous') {
        const list = resolution.candidates.map((p) => `#${p.number}`).join(', ');
        return {
          ok: false,
          message: `#${n} é uma issue vinculada a ${resolution.candidates.length} PRs (${list}) — ambíguo`,
          fix_hint: `Rode com o número do PR: senescal github sync done ${resolution.candidates[0].number}`,
        };
      } else {
        // not-found: N não é PR e nenhum PR vinculado à issue #N foi encontrado.
        searchHint = `#${n} não é um PR, e nenhum PR vinculado à issue #${n} foi encontrado (via Closes #${n} ou branch issue-${n})`;
      }
    } else if (titleQuery) {
      log.info(`Buscando PR aberto: "${titleQuery}"`);
      try {
        pr = findPR(titleQuery);
      } catch (err) {
        searchHint = err.message;
        // Fallback: PR já MERGED (auto-merge por workflow/app).
        log.info(`PR aberto não encontrado; tentando merged...`);
        try {
          const merged = JSON.parse(
            ghCli(['pr', 'list', '--state', 'merged', '--search', titleQuery, '--limit', '5', '--json', 'number,title,headRefName']),
          );
          if (merged.length === 1) pr = merged[0];
          else if (merged.length > 1) searchHint = `Ambíguo: ${merged.length} PRs merged com "${titleQuery}" — use #N`;
        } catch (err2) {
          searchHint = err2.message;
        }
      }
    }

    // Fallback: PR (open ou merged) da branch atual — SÓ quando nenhum seletor
    // explícito foi passado. Um #N/título que falhou ou deu ambíguo NÃO deve
    // silenciosamente cair no PR da branch (agiria no PR errado e engoliria o
    // searchHint "use #N"). numMatch implica titleQuery, então !titleQuery cobre ambos.
    if (!pr && !titleQuery) {
      const branch = getCurrentBranch(repoRoot);
      log.info(`Buscando PR (open/merged) para branch: ${branch}`);
      try {
        const prs = JSON.parse(
          ghCli(['pr', 'list', '--head', branch, '--state', 'all', '--limit', '10', '--json', 'number,title,headRefName']),
        );
        pr = prs[0] ?? null;
      } catch (err) {
        return { ok: false, message: err.message };
      }
    }

    if (!pr) {
      return {
        ok: false,
        message: titleQuery ? `PR não encontrado (open nem merged): ${searchHint}` : 'Nenhum PR para a branch atual',
        fix_hint: 'Uso: senescal github sync done <#PR | #issue | substring>  — resolve issue→PR pelo vínculo (Closes #N / branch issue-N); aceita PR já merged',
      };
    }

    log.info(`Encontrado: PR #${pr.number} — "${pr.title}"`);

    const status = getPRStatus(pr.number);
    const validation = validatePR(pr, status, { admin });
    if (!validation.ok) {
      return {
        ok: false,
        message: validation.message,
        // #187: preserva o fix_hint específico (ex.: "rode ... --admin"); só cai
        // no genérico quando validatePR não trouxe um.
        fix_hint: validation.fix_hint ?? 'Resolva reviews/checks antes de mergear',
      };
    }
    const action = validation.action; // 'merge' | 'reconcile'
    // #187: merge admin quando validatePR liberou via override (CI indisponível/sem sinal).
    const adminMerge = validation.admin === true;

    // Camada 2: marcadores de conflito no diff do PR (só ao mergear; reconcile já
    // passou por isso quando mergeou). Fail-open se o diff estiver indisponível.
    if (action === 'merge') {
      const markerCheck = checkPRConflictMarkers(pr.number);
      if (markerCheck.skipped) log.warn(markerCheck.message);
      if (!markerCheck.ok) {
        return { ok: false, message: markerCheck.message, fix_hint: 'Resolva os marcadores de conflito no diff antes de mergear' };
      }
    }

    if (dryRun) {
      log.warn('Modo --dry-run: nenhuma ação executada');
      const isReconcile = action === 'reconcile';
      const ciNote = adminMerge
        ? `CI ${classifyChecks(status.statusCheckRollup ?? []).state} → merge liberado por --admin (override manual)`
        : `CI: ${classifyChecks(status.statusCheckRollup ?? []).state}`;
      return {
        ok: true,
        dry_run: true,
        message: isReconcile
          ? `[dry-run] PR #${pr.number} já MERGED — só reconcile`
          : `[dry-run] Mergearia PR #${pr.number} "${pr.title}"${adminMerge ? ' (--admin)' : ''}`,
        details: [
          `PR #${pr.number}: ${pr.title} (state=${status.state})`,
          isReconcile
            ? 'Ação: reconcile (merge já feito por workflow/app)'
            : `Ação: gh pr merge --merge${isBranchCheckedOut(repoRoot, status.headRefName) ? ' (delete-branch adiado — branch em worktree; remoto via REST)' : ' --delete-branch'}${adminMerge ? ' --admin' : ''}`,
          isReconcile ? null : ciNote,
          `Sincroniza ${integ} (fetch + ff-only se seguro)`,
          'Resolve issues vinculadas (Closes #N), move board e limpa label pipeline:* órfã',
          buildCleanupDryRunDetail({ noCleanup, headRefName: status.headRefName }),
        ].filter(Boolean),
      };
    }

    let branchNote = '';
    if (action === 'merge') {
      // #308: detach da worktree IDE ANTES do `gh pr merge`. `gh pr merge` é
      // API do GitHub (NÃO executa `git merge` local), então hooks git
      // pre-merge-commit NÃO disparam aqui — precisamos chamar explicitamente.
      // (Ver src/agent/sync/ide-merge-hooks.mjs — fonte única da lógica.)
      const ideDetach = preMergeDetach(repoRoot, integ);
      if (ideDetach.action === 'detached') {
        log.info(`Worktree IDE detached antes do merge (${ideDetach.message})`);
      } else if (ideDetach.action === 'skipped' && ideDetach.message) {
        log.info(`Worktree IDE: ${ideDetach.message}`);
      }

      // Antes do merge: se o working dir está NA branch do PR, sai dela — detached
      // (modelo master-fixo; nunca anexa em `integ`) — para não perder a branch
      // quando --delete-branch a apagar.
      const preTreeClean = git(['status', '--porcelain'], { cwd: repoRoot, allowFail: true }).stdout === '';
      if (getCurrentBranch(repoRoot) === status.headRefName && preTreeClean) {
        const co = git(['checkout', '--detach', 'HEAD'], { cwd: repoRoot, allowFail: true });
        if (co.ok) log.info('Working dir detached antes do merge (evita perder a branch do PR ao deletá-la)');
      }

      // Windows: se a branch head continua com checkout em ALGUMA worktree, o
      // `gh pr merge --delete-branch` falha no delete LOCAL ('used by worktree')
      // e aborta o remoto junto — deixando o branch remoto órfão e reportando
      // "delete-branch" falsamente. Detectamos e deletamos o remoto à parte.
      const headBranchCheckedOut = isBranchCheckedOut(repoRoot, status.headRefName);

      // PRs-filho abertos que usam esta branch como base (stacked). Deletar o
      // remoto com filhos vivos os órfã/fecha — nesse caso preservamos e mandamos
      // retargetar antes (senescal github sync retarget).
      let openChildPRs = [];
      if (headBranchCheckedOut) {
        try {
          openChildPRs = JSON.parse(
            ghCli(['pr', 'list', '--base', status.headRefName, '--state', 'open', '--limit', '20', '--json', 'number'], { cwd: repoRoot }),
          );
        } catch { openChildPRs = []; }
      }

      const plan = planBranchDeletion({ headBranchCheckedOut, openChildPRs });

      // Merge
      log.info(adminMerge ? 'Fazendo merge (--admin, override manual)...' : 'Fazendo merge...');
      try {
        const mergeArgs = ['pr', 'merge', String(pr.number), '--merge'];
        if (plan.useGhDeleteFlag) mergeArgs.push('--delete-branch');
        if (adminMerge) mergeArgs.push('--admin'); // #187: some com o `gh pr merge --admin` cru
        ghCli(mergeArgs, { cwd: repoRoot });
        log.info(plan.useGhDeleteFlag ? 'Merge concluído, branch deletada' : 'Merge concluído (delete-branch adiado — branch em worktree)');
      } catch (err) {
        // gh pode sair não-zero no cleanup LOCAL mesmo com o merge já efetivado
        // no GitHub. Confirma o estado real antes de falhar, para não mascarar
        // um merge bem-sucedido como "erro não mapeado".
        const merged = /MERGED/i.test(getPRStatus(pr.number).state);
        if (!merged) throw err;
        log.info(`gh pr merge reportou erro no cleanup local, mas o PR #${pr.number} está MERGED — seguindo: ${err.message}`);
      }

      // Delete do remoto à parte quando o --delete-branch foi pulado por worktree.
      if (plan.deleteRemoteViaRest) {
        try {
          ghCli(buildDeleteRefArgs(REPO_OWNER, REPO_NAME, status.headRefName), { cwd: repoRoot });
          log.info(`Branch remoto '${status.headRefName}' deletado via REST (delete local pulado — em uso por worktree)`);
        } catch (err) {
          log.warn(`Não foi possível deletar o branch remoto '${status.headRefName}' via REST: ${err.message}`);
        }
      }

      branchNote = plan.useGhDeleteFlag
        ? 'merged (--merge, delete-branch)'
        : plan.deleteRemoteViaRest
          ? `merged (--merge); branch remoto deletado via REST; branch local '${status.headRefName}' preservada (em uso por worktree) — rode: senescal agent sync prune`
          : `merged (--merge); branch remoto '${status.headRefName}' PRESERVADO (${plan.childCount} PR(s)-filho o usam como base) — retargete antes: senescal github sync retarget <#PR-filho> --base <nova-base>`;
    } else {
      // CASO 4: PR já MERGED (ex.: auto-merge por workflow/app). Pula o
      // gh pr merge e o checkout pré-merge; só faz sync + reconcile.
      log.info(`PR #${pr.number} já MERGED — pulando merge, indo para reconcile`);
    }

    // Sincroniza a branch de integração localmente APENAS quando explicitamente
    // habilitado ou quando estamos no working dir principal. Em worktrees
    // secundarias o checkout/ff-only pode falhar porque a branch ja esta com
    // checkout em outra worktree; o merge ja foi efetuado no GitHub, entao o
    // sync local e opcional e pode ser feito manualmente depois.
    const syncLocal = ctx.config?.agents?.syncLocalIntegrationBranch ?? !isWorktree(repoRoot);
    if (syncLocal) {
      const remote = gitConfig(ctx).remote;
      const fetched = git(['fetch', remote, integ], { cwd: repoRoot, allowFail: true });
      if (!fetched.ok) {
        log.warn(`git fetch falhou (offline?) — pulei a sincronizacao do ${integ}`);
      } else {
        const treeClean = git(['status', '--porcelain'], { cwd: repoRoot, allowFail: true }).stdout === '';
        if (treeClean) {
          // Modelo master-fixo: o dir principal nunca segura `integ` como branch
          // checked-out — avança o ref local e detacha no novo topo (mesma dança
          // de `agent sync detach`; dono único em lib/git.mjs/detachAtRef).
          const synced = detachAtRef(repoRoot, integ, { remoteRef: `${remote}/${integ}` });
          if (synced.ok) {
            log.info(`${integ} sincronizado e dir principal detached no novo topo (fetch + ${remote}/${integ})`);
          } else {
            log.info(`Fetch de ${remote}/${integ} concluido. Working dir intocado (${synced.stderr || `${integ} em uso por outra worktree?`}).`);
          }
        } else {
          log.info(`Fetch de ${remote}/${integ} concluido. Working dir intocado (árvore suja).`);
        }
      }
    } else {
      log.info(`Sync local de ${integ} desabilitado (worktree secundaria); pulando detach/branch-force`);
    }

    // #308: re-attach da worktree IDE DEPOIS do detachAtRef (que avançou master
    // e detachou o dir principal no novo topo). `gh pr merge` é API do GitHub
    // (NÃO executa `git merge` local), então hooks git post-merge NÃO disparam
    // aqui — precisamos chamar explicitamente.
    // (Ver src/agent/sync/ide-merge-hooks.mjs — fonte única da lógica.)
    if (action === 'merge') {
      const ideReattach = postMergeReattach(repoRoot, integ);
      if (ideReattach.action === 'reattached') {
        log.info(`Worktree IDE re-attachada em ${integ} (${ideReattach.message})`);
      } else if (ideReattach.action === 'skipped' && ideReattach.message) {
        log.info(`Worktree IDE: ${ideReattach.message}`);
      }
    }

    // Reconciliação pós-merge: resolve Closes #N, move board e limpa label pipeline:* órfã.
    // Extraído em lib/reconcile.mjs (reuso por sync reconcile standalone).
    await reconcileMergedPR(pr.number, pr.title, { log, repoRoot, forceClose });

    // #327: cleanup automático de worktree de issue após merge.
    // Deriva o número da issue do headRefName (padrão novo i<N>-* ou legacy
    // issue-<N> ou prefixo/issue-<N>). Se encontrado e --no-cleanup não foi
    // passado, tenta remover a worktree automaticamente.
    let cleanupResult = null;
    if (!noCleanup) {
      const issueNum = extractIssueNumberFromBranch(status.headRefName);
      if (issueNum) {
        cleanupResult = cleanupIssueWorktree(ctx, issueNum);
        if (cleanupResult.removed) {
          log.info(`Cleanup: ${cleanupResult.message}`);
        } else {
          log.info(`Cleanup: ${cleanupResult.message}`);
        }
      }
    }

    const cleanupDetail = cleanupResult
      ? `Cleanup: ${cleanupResult.message}`
      : noCleanup
        ? 'Cleanup: pulado (--no-cleanup)'
        : null;

    return {
      ok: true,
      message: action === 'reconcile'
        ? `PR #${pr.number} reconciliado (já merged) — task finalizada`
        : `PR #${pr.number} merged — task finalizada`,
      details: [
        `PR #${pr.number}: ${action === 'reconcile' ? 'já merged (reconcile)' : branchNote}`,
        `Branch: ${status.headRefName}`,
        `Status: Done`,
        cleanupDetail,
      ].filter(Boolean),
    };
  },
};
