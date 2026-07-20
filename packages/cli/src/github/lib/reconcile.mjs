/**
 * github/lib/reconcile.mjs — Reconciliação pós-merge de um PR
 *
 * Resolve as issues vinculadas (Closes/Resolves/Fixes #N) de forma
 * DETERMINÍSTICA, move o PR e as issues para Done no projeto e limpa a label
 * pipeline:* órfã (estado terminal = state CLOSED da própria issue — SFF-012/D-04).
 * Idempotente: pode ser chamado logo após o merge (sync done) OU depois, para
 * um PR já mergeado por workflow/app que o dev não acompanhou (sync reconcile).
 *
 * Extraído de sync/done.mjs (CASO 5) para reuso entre done e reconcile.
 *
 * SFF-010: fuzzy por título removido (D-07). SFF-011: cascata de sub-issues
 * removida (só as referenciadas via Closes #A,#B são fechadas — pelo próprio
 * merge do GitHub). SFF-012: clearPipelineState no caminho de Done.
 */

import {
  findProjectItemForPR,
  findProjectItemForIssue,
  ensureProjectItemForIssue,
  moveToStatus,
  clearPipelineState,
} from './github.mjs';
import { ghCli } from './sh.mjs';
import { STATUS_OPTIONS } from './config.mjs';
import { pipelineStateOf } from './playbook.mjs';

const CLOSING_KEYWORDS = 'close[sd]?|fix(?:e[sd])?|resolve[sd]?';

/**
 * O corpo do PR tem uma keyword de fechamento (Close/Closes/Closed, Fix/Fixes/
 * Fixed, Resolve/Resolves/Resolved) apontando exatamente para #n?
 * Case-insensitive; ancorado ao N exato (`#42` não casa `#420` nem `#4`).
 * `Refs`/`Part of`/menção nua do número NUNCA casam aqui (issue #188).
 * @param {string|null|undefined} bodyText
 * @param {number} n
 * @returns {boolean}
 */
function bodyHasClosingKeyword(bodyText, n) {
  if (!bodyText) return false;
  const re = new RegExp(`\\b(?:${CLOSING_KEYWORDS})\\b\\s*:?\\s*#${n}(?!\\d)`, 'i');
  return re.test(String(bodyText));
}

/**
 * Issues EXPLICITAMENTE vinculadas a um PR — determinístico, zero heurística (SFF-010).
 * (a) closingIssuesReferences (Closes/Fixes/Resolves #N no body/commits);
 * (b) fallback: padrão issue-(\d+) no head ref — GATED pela keyword de fechamento
 *     no corpo do PR (issue #188): `Refs`/`Part of`/menção nua NUNCA movem a
 *     issue do branch-fallback; só `Closes|Fixes|Resolves #N` (ou `--closes`
 *     explícito) move.
 * Título do PR NUNCA é usado (D-07: fuzzy removido sem flag de compat).
 * Pura — testável sem rede.
 * @param {{ closingRefs?: Array<{ number?: number }>, headRefName?: string|null,
 *   bodyText?: string|null, forceClose?: boolean }} args
 *   forceClose: undefined = gated pelo corpo (default) · true = `--closes`
 *   (força o branch-fallback cego, ignora o corpo) · false = `--no-close`
 *   (suprime o branch-fallback mesmo com keyword no corpo).
 * @returns {number[]} únicos, ordem de descoberta
 */
export function explicitLinkedIssues({ closingRefs, headRefName, bodyText, forceClose }) {
  if (forceClose !== undefined && typeof forceClose !== 'boolean') {
    throw new Error(`explicitLinkedIssues: forceClose deve ser boolean|undefined (recebido: ${JSON.stringify(forceClose)})`);
  }
  const nums = [];
  for (const ref of closingRefs ?? []) {
    if (ref?.number && !nums.includes(ref.number)) nums.push(ref.number);
  }
  if (nums.length === 0 && headRefName) {
    const m = String(headRefName).match(/issue-(\d+)/i);
    if (m) {
      const n = Number(m[1]);
      const gated = forceClose === true
        || (forceClose !== false && bodyHasClosingKeyword(bodyText, n));
      if (gated) nums.push(n);
    }
  }
  return nums;
}

/**
 * Resolve os números das issues vinculadas a um PR (fechamento determinístico).
 * Wrapper de rede em torno de `explicitLinkedIssues`: faz o `gh pr view` e repassa
 * os campos brutos (incluindo `body`, para o gate por keyword — issue #188). SE
 * vazio → nada a fechar/mover (fechamento determinístico, sem fuzzy por título).
 * Mantém `prTitle` na assinatura por compat de chamada (consumidores em sync/done
 * e sync/reconcile passam), mas NÃO o usa.
 *
 * @param {number} prNumber
 * @param {string} prTitle — NÃO usado (fuzzy removido em SFF-010/D-07); mantido por compat.
 * @param {{ log: object, repoRoot: string, forceClose?: boolean }} opts
 *   forceClose: repassado a `explicitLinkedIssues` (undefined=gated pelo corpo ·
 *   true=`--closes` · false=`--no-close`).
 * @returns {Promise<number[]>}
 */
export async function resolveLinkedIssues(prNumber, prTitle, { log, repoRoot, forceClose }) {
  void prTitle; // compat de assinatura; título nunca é usado (SFF-010).
  try {
    const prData = JSON.parse(
      ghCli(['pr', 'view', String(prNumber), '--json', 'closingIssuesReferences,headRefName,body'], { cwd: repoRoot }),
    );
    const nums = explicitLinkedIssues({
      closingRefs: prData.closingIssuesReferences ?? [],
      headRefName: prData.headRefName,
      bodyText: prData.body,
      forceClose,
    });
    if (nums.length === 0) {
      log.info('PR sem issues explicitamente referenciadas — nada a fechar/mover (fechamento determinístico)');
    }
    return nums;
  } catch (err) {
    log.warn(`Erro ao resolver issues vinculadas: ${err.message}`);
    return [];
  }
}

/**
 * Reconcilia um PR merged: move issues/PR para Done e limpa label pipeline:* órfã.
 * NÃO fecha sub-issues em cascata (SFF-011) — só as referenciadas pelo próprio PR
 * (Closes #A,#B) são fechadas, e isso o GitHub faz no merge.
 * @param {number} prNumber
 * @param {string} prTitle — repassado a resolveLinkedIssues (compat); não usado.
 * @param {{ log: object, repoRoot: string, forceClose?: boolean }} opts
 *   forceClose: repassado a `resolveLinkedIssues`/`explicitLinkedIssues`
 *   (undefined=gated pelo corpo · true=`--closes` · false=`--no-close`).
 * @returns {Promise<{ firstIssueNumber: number|null }>}
 */
export async function reconcileMergedPR(prNumber, prTitle, { log, repoRoot, forceClose }) {
  log.info(`Resolvendo issue(s) vinculada(s) ao PR #${prNumber}...`);
  const issueNumbers = await resolveLinkedIssues(prNumber, prTitle, { log, repoRoot, forceClose });

  let firstIssueNumber = null;
  for (const num of issueNumbers) {
    try {
      const item = await ensureProjectItemForIssue(num);
      await moveToStatus(item.itemId, STATUS_OPTIONS.done);
      log.info(`Issue #${num} movida para Done`);
      if (!firstIssueNumber) firstIssueNumber = num;
    } catch (err) {
      log.warn(`Não foi possível mover issue #${num} para Done: ${err.message}`);
    }
    // SFF-012 / D-04: estado terminal = state CLOSED; remove label pipeline:* órfã. Best-effort.
    try {
      const { removed } = clearPipelineState(num);
      if (removed.length) log.info(`Issue #${num}: label ${removed.join(', ')} removida (estado terminal = CLOSED)`);
    } catch (err) {
      log.warn(`Não foi possível limpar pipeline:* da #${num}: ${err.message}`);
    }
  }

  log.info('Movendo PR para "Done" no projeto...');
  try {
    const prItem = findProjectItemForPR(prNumber);
    await moveToStatus(prItem.itemId, STATUS_OPTIONS.done);
  } catch (err) {
    log.warn(`Não foi possível mover PR #${prNumber} para Done: ${err.message}`);
  }

  return { firstIssueNumber };
}

/**
 * PURA — sem rede. Dada uma lista de issues (vindas de `gh issue list --state
 * closed`), retorna as que ainda carregam label pipeline:* órfã. Reusa
 * pipelineStateOf (DRY: fonte única do prefixo `pipeline:` — playbook.mjs).
 * @param {Array<{ number: number, title?: string, state?: string, labels?: Array<{ name: string }> }>} issues
 * @returns {Array<{ number: number, title: string, pipelineState: string }>}
 */
export function orphanPipelineClosedIssues(issues) {
  const out = [];
  for (const it of issues ?? []) {
    if (!it || typeof it.number !== 'number') continue;
    // Guarda defensiva: só CLOSED (o gh já filtra por --state closed; toleramos
    // 'CLOSED'/'closed' sem depender do casing do gh). Fail-safe: `state`
    // ausente/nulo NÃO conta como CLOSED — "não sei, não mexo" — para não
    // curar (remover label + mover board) um item por engano nesta operação
    // de mutação em massa.
    if (String(it.state ?? '').toLowerCase() !== 'closed') continue;
    const st = pipelineStateOf((it.labels ?? []).map((l) => l.name));
    if (st) out.push({ number: it.number, title: it.title ?? '', pipelineState: st });
  }
  return out;
}

/**
 * Cura o board drift FORA da janela de PRs merged: varre issues CLOSED com label
 * pipeline:* órfã, limpa a label (clearPipelineState) e move o item do board para
 * Done SE ele existir (find-only — nunca ADD). Independente de --days/PR. Cobre
 * close manual ou PR de merge antigo (SFF-001: detecção já existe em check
 * context; esta é a cura). Best-effort por issue (erro de uma não aborta as demais).
 * @param {{ log: object, dryRun?: boolean, limit?: number }} opts
 * @returns {Promise<{ scanned: number, orphans: number, cured: number, moved: number,
 *   items: Array<{ number: number, pipelineState: string, removed: string[], boardMoved: boolean }> }>}
 */
export async function reconcileClosedPipelineIssues({ log, dryRun = false, limit = 200 }) {
  const raw = ghCli(['issue', 'list', '--state', 'closed', '--json', 'number,title,state,labels', '--limit', String(limit)]);
  const issues = raw ? JSON.parse(raw) : [];
  const orphans = orphanPipelineClosedIssues(issues);

  const items = [];
  let cured = 0;
  let moved = 0;

  for (const o of orphans) {
    if (dryRun) {
      items.push({ number: o.number, pipelineState: o.pipelineState, removed: [], boardMoved: false });
      continue;
    }
    // 1. Cura primária: remover label pipeline:* órfã (estado terminal = CLOSED — D-04).
    let removed = [];
    try {
      ({ removed } = clearPipelineState(o.number));
      if (removed.length) { cured++; log.info(`#${o.number}: label ${removed.join(', ')} removida (CLOSED, pipeline:${o.pipelineState} órfã)`); }
    } catch (err) {
      log.warn(`Não foi possível limpar pipeline:* da #${o.number}: ${err.message}`);
    }
    // 2. Cura de board (best-effort, FIND-ONLY): move p/ Done se o item existir.
    let boardMoved = false;
    try {
      const item = findProjectItemForIssue(o.number);
      await moveToStatus(item.itemId, STATUS_OPTIONS.done);
      boardMoved = true;
      moved++;
      log.info(`#${o.number}: item do board movido para Done`);
    } catch (err) {
      log.info(`#${o.number}: fora do board (ou já Done) — só a label foi curada [${err.message}]`);
    }
    items.push({ number: o.number, pipelineState: o.pipelineState, removed, boardMoved });
  }

  return { scanned: issues.length, orphans: orphans.length, cured, moved, items };
}
