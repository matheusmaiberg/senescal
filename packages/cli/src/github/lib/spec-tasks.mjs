/**
 * github/lib/spec-tasks.mjs — Parsing PURO de `tasks.md` em tarefas.
 *
 * Zero fs/rede/git — só string → estrutura, 100% testável com literais. Vive
 * separado do plugin `make/issues-from-spec` (que tem deps de gh/config) para
 * poder ser testado isolado, sem carregar o CLI inteiro.
 */

const CHECKBOX_RE = /^\s*[-*]\s+\[[ xX~!]\]\s+(.+)$/;

/**
 * Extrai as tarefas de um `tasks.md`. Dois modos, auto-detectados:
 *
 *  - **Hierárquico (DEFAULT quando aplicável):** se existem headings nível 3
 *    (`### ...`) que CONTÊM checkboxes, cada heading vira UMA tarefa (título =
 *    heading, corpo = o conteúdo do grupo até o próximo heading). Cobre o
 *    `tasks.md` organizado por grupo — ex.: `### TG-01 — ...` com sub-checkboxes
 *    Test/Impl/Review (1 TG = 1 sub-issue, não 3). Headings nível 1-2 (`#`/`##`)
 *    fecham o grupo, então checkboxes soltos sob `##` (pré-requisitos, DoD) NÃO
 *    viram tarefa.
 *  - **Flat (fallback):** sem nenhum grupo-com-checkbox → 1 checkbox = 1 tarefa
 *    (comportamento legado; preserva specs não-hierárquicas).
 *
 * @param {string} tasksContent
 * @returns {Array<{ title: string, body: string }>}
 */
export function extractTasks(tasksContent) {
  const lines = (tasksContent ?? '').split(/\r?\n/);

  // 1) Agrupa por heading nível 3; heading nível 1-2 fecha o grupo corrente.
  const groups = [];
  let current = null;
  for (const line of lines) {
    const h3 = /^###\s+(.+?)\s*$/.exec(line);
    if (h3) {
      current = { title: h3[1].trim(), lines: [] };
      groups.push(current);
    } else if (/^#{1,2}\s/.test(line)) {
      current = null;
    } else if (current) {
      current.lines.push(line);
    }
  }

  // 2) Hierárquico: só grupos que de fato têm checkbox viram tarefa.
  const hierarchical = groups.filter((g) => g.lines.some((l) => CHECKBOX_RE.test(l)));
  if (hierarchical.length > 0) {
    return hierarchical.map((g) => ({ title: g.title, body: g.lines.join('\n').trim() }));
  }

  // 3) Flat (fallback): 1 checkbox = 1 tarefa.
  const tasks = [];
  for (const line of lines) {
    const m = CHECKBOX_RE.exec(line);
    if (m) {
      const title = m[1].trim().replace(/\s+#.*$/, '').trim();
      if (title) tasks.push({ title, body: '' });
    }
  }
  return tasks;
}

/**
 * Extrai o identificador de grupo de tarefa (`TG-NN`) do título de uma task —
 * usado para mapear task ↔ sub-issue de forma estável (idempotência + deps).
 *
 * @param {string} title
 * @returns {string|null} ex.: "TG-03" (normalizado maiúsculo) ou null
 */
export function taskTgId(title) {
  const m = /\b(TG-\d+)\b/i.exec(title ?? '');
  return m ? m[1].toUpperCase() : null;
}

/**
 * Parseia as dependências declaradas no corpo de uma task, no formato
 * `Depende de: TG-02, TG-03` (mesma convenção do parseDependsOn, mas por TG em
 * vez de #N — os números das issues ainda não existem quando a spec é escrita).
 *
 * @param {string} body
 * @returns {string[]} ids de TG únicos (ex.: ["TG-02", "TG-03"])
 */
export function parseTaskDeps(body) {
  const ids = new Set();
  const re = /^>?\s*Depende de:\s*([^\r\n]*)/gim;
  for (const m of (body ?? '').matchAll(re)) {
    for (const t of m[1].matchAll(/\bTG-\d+\b/gi)) ids.add(t[0].toUpperCase());
  }
  return [...ids];
}
