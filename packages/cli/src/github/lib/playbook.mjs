/**
 * github/lib/playbook.mjs — Parsing determinístico de issues-playbook (Camada 2)
 *
 * Todo o "julgamento" que antes era de agentes vira função pura aqui:
 * fila de execução, dependências, formato playbook, gates, EARS.
 * Zero IA — regex e ordenação estáveis; mesmo input → mesmo output.
 *
 * Dep: lib/sh.mjs (ghCli), lib/transport/graphql.mjs (execRESTAsync). Config injetada pelos wrappers em github.mjs.
 */

import { ghCli, ghCliAsync } from './sh.mjs';
import { execRESTAsync } from './transport/graphql.mjs';

// ─── Parsing puro (sem rede) ─────────────────────────────────────────────────

/**
 * Extrai dependências do texto. Aceita duas formas:
 *   1. Linha inline (canônica): "Depende de: #15" / "Depende de: #15, #17".
 *   2. Seção com heading:        "## Depende de" / "## Dependência(s)" / "## Depends on"
 *      seguida dos #N nas linhas seguintes (até o próximo heading ou fence).
 * "Depende de: —", "Nenhuma" ou ausência ⇒ [].
 * @param {string} body
 * @returns {number[]} números das issues bloqueadoras (únicos, ordenados)
 */
export function parseDependsOn(body) {
  const text = body ?? '';
  const deps = new Set();

  // Forma canônica: linha inline. Captura até "·", "|" ou fim de linha —
  // "Bloqueia: #M" na mesma linha NÃO é dependência.
  const inlineRe = /^>?\s*Depende de:\s*([^·|\r\n]*)/gim;
  for (const m of text.matchAll(inlineRe)) {
    for (const ref of m[1].matchAll(/#(\d+)/g)) deps.add(Number(ref[1]));
  }

  // Forma tolerante: seção com heading, capturando os #N das linhas seguintes até
  // o próximo heading ou fence de código. Evita que a dependência se perca quando
  // o autor escreve a seção em vez da linha inline (regressão pega ao vivo em
  // `sync deps`: "Nada a sincronizar" apesar de a issue declarar a dependência).
  const lines = text.split(/\r?\n/);
  const depHeadingRe = /^#{1,6}\s+(?:Depend[êe]ncias?|Depende de|Depends?\s+on)\b/i;
  for (let i = 0; i < lines.length; i++) {
    if (!depHeadingRe.test(lines[i])) continue;
    for (let j = i + 1; j < lines.length && !/^(?:#{1,6}\s|```)/.test(lines[j]); j++) {
      for (const ref of lines[j].matchAll(/#(\d+)/g)) deps.add(Number(ref[1]));
    }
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

/**
 * Extrai o texto de uma seção (heading nível 2-3) do body de uma issue.
 * Tenta os headings NA ORDEM (ex.: ['Objetivo', 'Contexto']) e retorna a
 * primeira seção NÃO-VAZIA. Matching igual ao validatePlaybook (aceita
 * prefixo antes do nome: "## 🎯 Objetivo") e scan-até-heading/fence igual
 * ao parseDependsOn. Puro: sem rede. Nada encontrado → null (fora do padrão).
 * @param {string|null|undefined} body
 * @param {string[]} headings - nomes de seção, sem os '#'
 * @returns {{ heading: string, text: string }|null}
 */
export function extractSection(body, headings) {
  const lines = (body ?? '').split(/\r?\n/);
  for (const h of headings) {
    const esc = h.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const re = new RegExp(`^#{2,3}\\s+.*${esc}\\b`, 'i');
    const i = lines.findIndex((l) => re.test(l));
    if (i === -1) continue;
    const out = [];
    for (let j = i + 1; j < lines.length && !/^(?:#{1,6}\s|```)/.test(lines[j]); j++) out.push(lines[j]);
    const text = out.join('\n').trim();
    if (text) return { heading: h, text };
  }
  return null;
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

/**
 * Expande referências EARS com ranges: "PMS-010..014", "PMS-033..PMS-034",
 * "PMS-003, PMS-012" → lista de IDs individuais.
 * @param {string} text
 * @returns {string[]} IDs únicos, ordenados
 */
export function expandEarsRanges(text) {
  const ids = new Set();
  const rangeRe = /\b([A-Z]{2,6})-(\d{3})\.\.(?:[A-Z]{2,6}-)?(\d{3})\b/g;
  let rest = text ?? '';
  let m;
  while ((m = rangeRe.exec(rest)) !== null) {
    const [, prefix, from, to] = m;
    for (let i = Number(from); i <= Number(to); i++) {
      ids.add(`${prefix}-${String(i).padStart(3, '0')}`);
    }
  }
  rest = rest.replace(rangeRe, ' ');
  for (const id of parseEarsIds(rest)) ids.add(id);
  return [...ids].sort();
}

// ─── Estado do pipeline (labels exclusivas pipeline:*) ──────────────────────

/** Estados válidos do pipeline por issue — retomável após crash de workflow. */
export const PIPELINE_STATES = ['spec', 'ready', 'implementing', 'fix-1', 'fix-2', 'review', 'escalated'];

/** Estados que indicam issue já reservada por outra sessão (lease in-flight). */
export const IN_FLIGHT = new Set(['implementing', 'fix-1', 'fix-2', 'review']);

/**
 * Deriva o estado do pipeline a partir dos NOMES das labels.
 * Fonte única (DRY) — toda superfície de leitura extrai pipeline:* daqui,
 * nunca re-deriva inline (regressão: cada cópia dessincroniza o state canônico).
 * @param {string[]} labelNames
 * @returns {string|null} ex.: 'implementing' | 'review' | null
 */
export function pipelineStateOf(labelNames) {
  return (labelNames ?? []).find((n) => n.startsWith('pipeline:'))?.slice('pipeline:'.length) ?? null;
}

// ─── REST (recebem owner/name — wrappers injetam config) ────────────────────

/**
 * Lista issues de um milestone via REST com paginação completa.
 *
 * Usa `--paginate --slurp` para cobrir milestones com mais de 100 issues:
 * `--paginate` segue o header Link automaticamente; `--slurp` agrupa todas as
 * páginas (cada uma um array) num array de arrays, que achatamos com flat().
 *
 * @returns {Array<{ number, title, body, state, id, labels, pipelineState, isUmbrella: boolean }>}
 */
export function listMilestoneIssues(repoOwner, repoName, milestoneNumber, { state = 'open' } = {}) {
  const raw = ghCli([
    'api',
    `repos/${repoOwner}/${repoName}/issues?milestone=${milestoneNumber}&state=${state}&per_page=100`,
    '--paginate',
    '--slurp',
  ]);
  // --slurp produz um array de páginas (cada página é um array de issues).
  // flat(1) achata para um único array de issues.
  const pages = JSON.parse(raw);
  const all = Array.isArray(pages[0]) ? pages.flat(1) : pages;
  return all
    .filter((i) => !i.pull_request)
    .map((i) => ({
      number: i.number,
      title: i.title,
      body: i.body ?? '',
      state: i.state,
      id: i.id,
      labels: (i.labels ?? []).map((l) => l.name),
      pipelineState: pipelineStateOf((i.labels ?? []).map((l) => l.name)),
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
 * Versão assíncrona de getNativeBlockedBy — permite paralelismo via Promise.all.
 * @returns {Promise<Array<{ number: number, state: string }>>}
 */
export async function getNativeBlockedByAsync(repoOwner, repoName, issueNumber) {
  const items = await execRESTAsync(
    `repos/${repoOwner}/${repoName}/issues/${issueNumber}/dependencies/blocked_by?per_page=100`,
  );
  return items.map((i) => ({ number: i.number, state: i.state }));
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

/** Garante que a label existe no repo (idempotente — 422 "já existe" é ok). */
export function ensureLabel(repoOwner, repoName, name, color = 'ededed') {
  try {
    ghCli([
      'api', `repos/${repoOwner}/${repoName}/labels`,
      '-X', 'POST', '-f', `name=${name}`, '-f', `color=${color}`,
    ]);
  } catch (err) {
    if (!/already_exists|422/.test(err.message)) throw err;
  }
}

/** Lista os nomes das labels atuais de uma issue (helper privado — DRY). */
function listIssueLabels(repoOwner, repoName, issueNumber) {
  const raw = ghCli(['api', `repos/${repoOwner}/${repoName}/issues/${issueNumber}/labels`]);
  return JSON.parse(raw).map((l) => l.name);
}

/** Remove uma label pipeline:* da issue (helper privado — DRY; idempotente). */
function removePipelineLabel(repoOwner, repoName, issueNumber, label) {
  ghCli([
    'api', `repos/${repoOwner}/${repoName}/issues/${issueNumber}/labels/${encodeURIComponent(label)}`,
    '-X', 'DELETE',
  ]);
}

/**
 * Seta o estado do pipeline de uma issue como label EXCLUSIVA `pipeline:<state>`
 * (remove as demais pipeline:*). Estado vive no GitHub → pipeline retomável.
 * @returns {{ previous: string|null }}
 */
export function setPipelineState(repoOwner, repoName, issueNumber, state) {
  const labelName = `pipeline:${state}`;
  ensureLabel(repoOwner, repoName, labelName, '1d76db');

  const current = listIssueLabels(repoOwner, repoName, issueNumber);
  const previous = current.find((l) => l.startsWith('pipeline:')) ?? null;

  for (const l of current.filter((l) => l.startsWith('pipeline:') && l !== labelName)) {
    removePipelineLabel(repoOwner, repoName, issueNumber, l);
  }
  if (!current.includes(labelName)) {
    ghCli([
      'api', `repos/${repoOwner}/${repoName}/issues/${issueNumber}/labels`,
      '-X', 'POST', '-f', `labels[]=${labelName}`,
    ]);
  }
  return { previous: previous === labelName ? null : previous };
}

/**
 * Remove QUALQUER label pipeline:* da issue (estado terminal = state CLOSED da
 * própria issue; nunca criamos pipeline:done — D-04). Idempotente.
 * @returns {{ removed: string[] }} nomes das labels removidas (vazio se não havia)
 */
export function clearPipelineState(repoOwner, repoName, issueNumber) {
  const targets = listIssueLabels(repoOwner, repoName, issueNumber).filter((l) => l.startsWith('pipeline:'));
  for (const l of targets) {
    removePipelineLabel(repoOwner, repoName, issueNumber, l);
  }
  return { removed: targets };
}
