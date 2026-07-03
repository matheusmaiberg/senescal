/**
 * github/lib/playbook.mjs — Parsing determinístico de issues-playbook (Camada 2)
 *
 * Todo o "julgamento" que antes era de agentes vira função pura aqui:
 * fila de execução, dependências, formato playbook, gates, EARS.
 * Zero IA — regex e ordenação estáveis; mesmo input → mesmo output.
 *
 * Dep: lib/sh.mjs (ghCli). Config injetada pelos wrappers em github.mjs.
 */

import { ghCli } from './sh.mjs';

// ─── Parsing puro (sem rede) ─────────────────────────────────────────────────

/**
 * Extrai dependências do texto: linhas "Depende de: #15" / "Depende de: #15, #17".
 * "Depende de: —" ou ausência ⇒ [].
 * @param {string} body
 * @returns {number[]} números das issues bloqueadoras (únicos, ordenados)
 */
export function parseDependsOn(body) {
  const deps = new Set();
  // Captura até "·", "|" ou fim de linha — "Bloqueia: #M" na mesma linha NÃO é dependência.
  const re = /^>?\s*Depende de:\s*([^·|\r\n]*)/gim;
  let m;
  while ((m = re.exec(body ?? '')) !== null) {
    for (const ref of m[1].matchAll(/#(\d+)/g)) deps.add(Number(ref[1]));
  }
  return [...deps].sort((a, b) => a - b);
}

/**
 * Extrai o bloco de gates executáveis da issue:
 *
 * ```gates
 * pnpm exec tsc --noEmit
 * pnpm exec prisma validate
 * ```
 *
 * Uma linha = um comando. Linhas vazias e comentários (#) são ignorados.
 * @param {string} body
 * @returns {string[]} comandos na ordem declarada
 */
export function parseGatesBlock(body) {
  const m = /```gates\r?\n([\s\S]*?)```/.exec(body ?? '');
  if (!m) return [];
  return m[1]
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l && !l.startsWith('#'));
}

/** Seções obrigatórias de uma issue-playbook (headings nível 2). */
export const REQUIRED_PLAYBOOK_SECTIONS = [
  'Objetivo',
  'Estado atual',
  'Especificação',
  'Arquivos',
  'Critérios de aceite',
  'Perguntas bloqueantes',
];

/**
 * Valida o formato playbook de um body de issue. Puro: sem rede.
 * @param {string} body
 * @returns {{ ok: boolean, missing: string[], hasGates: boolean, hasHeader: boolean }}
 */
export function validatePlaybook(body) {
  const text = body ?? '';
  const missing = REQUIRED_PLAYBOOK_SECTIONS.filter(
    (s) => !new RegExp(`^##\\s+.*${s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`, 'im').test(text),
  );
  const hasGates = parseGatesBlock(text).length > 0;
  const hasHeader = /\*\*Playbook de implementa/i.test(text);
  if (!hasGates) missing.push('bloco ```gates');
  if (!hasHeader) missing.push('header "> **Playbook de implementação**"');
  return { ok: missing.length === 0, missing, hasGates, hasHeader };
}

/**
 * Extrai IDs EARS (`PMS-010`, `BE-001`, …) de um texto.
 * @param {string} text
 * @returns {string[]} IDs únicos, ordenados
 */
export function parseEarsIds(text) {
  const ids = new Set();
  for (const m of (text ?? '').matchAll(/\b([A-Z]{2,6}-\d{3})\b/g)) ids.add(m[1]);
  return [...ids].sort();
}

/**
 * Ordenação topológica determinística (Kahn; empate → menor número primeiro).
 * Dependências fora do conjunto são tratadas como satisfeitas (ex.: issue já fechada).
 *
 * @param {Array<{ number: number, dependsOn: number[] }>} issues
 * @returns {{ order: number[], cycle: number[] }} — cycle não-vazio ⇒ dependência circular
 */
export function topoSort(issues) {
  const inSet = new Set(issues.map((i) => i.number));
  const pending = new Map(issues.map((i) => [i.number, i.dependsOn.filter((d) => inSet.has(d))]));
  const order = [];

  while (pending.size > 0) {
    const ready = [...pending.entries()]
      .filter(([, deps]) => deps.every((d) => !pending.has(d)))
      .map(([n]) => n)
      .sort((a, b) => a - b);
    if (ready.length === 0) break; // ciclo
    for (const n of ready) {
      order.push(n);
      pending.delete(n);
    }
  }

  return { order, cycle: [...pending.keys()].sort((a, b) => a - b) };
}

// ─── REST (recebem owner/name — wrappers injetam config) ────────────────────

/**
 * Lista issues de um milestone via REST (inclui body e sub_issues_summary; PRs são filtrados).
 * @returns {Array<{ number, title, body, state, id, isUmbrella: boolean }>}
 */
export function listMilestoneIssues(repoOwner, repoName, milestoneNumber, { state = 'open' } = {}) {
  const raw = ghCli([
    'api',
    `repos/${repoOwner}/${repoName}/issues?milestone=${milestoneNumber}&state=${state}&per_page=100`,
  ]);
  return JSON.parse(raw)
    .filter((i) => !i.pull_request)
    .map((i) => ({
      number: i.number,
      title: i.title,
      body: i.body ?? '',
      state: i.state,
      id: i.id,
      isUmbrella: (i.sub_issues_summary?.total ?? 0) > 0,
    }));
}

/** Estado de uma issue avulsa (para dependências fora do milestone). */
export function getIssueState(repoOwner, repoName, issueNumber) {
  const raw = ghCli(['api', `repos/${repoOwner}/${repoName}/issues/${issueNumber}`]);
  const data = JSON.parse(raw);
  return { number: data.number, state: data.state, id: data.id, title: data.title };
}

/**
 * Dependências NATIVAS do GitHub (blocked_by) de uma issue.
 * @returns {Array<{ number: number, state: string }>}
 */
export function getNativeBlockedBy(repoOwner, repoName, issueNumber) {
  const raw = ghCli([
    'api',
    `repos/${repoOwner}/${repoName}/issues/${issueNumber}/dependencies/blocked_by?per_page=100`,
  ]);
  return JSON.parse(raw).map((i) => ({ number: i.number, state: i.state }));
}

/**
 * Adiciona uma dependência nativa: `issueNumber` passa a ser bloqueada por `blockingIssueId`
 * (id de BANCO da issue bloqueadora, não o número). Idempotência é do caller (GET antes).
 */
export function addNativeBlockedBy(repoOwner, repoName, issueNumber, blockingIssueId) {
  ghCli([
    'api',
    `repos/${repoOwner}/${repoName}/issues/${issueNumber}/dependencies/blocked_by`,
    '-X', 'POST',
    '-F', `issue_id=${blockingIssueId}`,
  ]);
}
