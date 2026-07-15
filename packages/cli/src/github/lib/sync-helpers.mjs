/**
 * github/lib/sync-helpers.mjs — Helpers puros compartilhados (camada 2)
 *
 * Funções sem side-effects, testáveis em isolamento.
 * Usados por: sync/pr.mjs, sync/done.mjs, check/list.mjs, check/board.mjs
 */

/**
 * Extrai o número do PR de uma URL do GitHub.
 *
 * Padrão esperado: https://github.com/<owner>/<repo>/pull/<N>[?|#|/|fim]
 *
 * @param {string} url
 * @returns {string} — número como string
 * @throws {Error} se a URL não contiver um número de PR válido
 */
export function parsePrNumber(url) {
  const m = String(url ?? '').match(/\/pull\/(\d+)(?:[/?#]|$)/);
  if (!m) {
    throw new Error(
      `URL de PR inválida ou sem número: "${url}". ` +
        'Esperado: https://github.com/<owner>/<repo>/pull/<N>',
    );
  }
  return m[1];
}

/**
 * Normaliza um string de status para comparação case-insensitive e
 * independente de separadores (espaço, underscore, hífen).
 *
 * Exemplos:
 *   "In Progress" → "inprogress"
 *   "in_progress" → "inprogress"
 *   "IN-PROGRESS" → "inprogress"
 *
 * @param {string} s
 * @returns {string}
 */
export function normalizeStatus(s) {
  return String(s ?? '')
    .toLowerCase()
    .replace(/[\s_-]+/g, '');
}

/**
 * Extrai linhas de tarefas (checkboxes) de um tasks.md.
 * Retorna null se não houver tarefas. Movido de sync/pr.mjs para reuso
 * entre sync/pr, sync/spec-pr e sync/reconcile.
 *
 * @param {string} tasksContent
 * @returns {string | null}
 */
export function parseTasksForPR(tasksContent) {
  const lines = tasksContent.split(/\r?\n/);
  const taskLines = lines.filter((l) => /^\s*[-*]\s+\[[ xX~!]\]/.test(l));
  if (taskLines.length === 0) return null;
  return taskLines.map((l) => l.trim()).join('\n');
}

/**
 * Decide o milestone a aplicar a um PR: prioriza o milestone já atribuído à
 * ISSUE resolvida; só cai no milestone ativo do contexto se a issue não tiver
 * um. (CASO 2 — antes a prioridade era invertida: ativo ?? meta.)
 *
 * Ambos os argumentos têm shape { number, title } | null.
 *
 * @param {{ number: number, title: string } | null} metaMilestone
 * @param {{ number: number, title: string } | null} activeMilestone
 * @returns {{ number: number, title: string } | null}
 */
export function choosePRMilestone(metaMilestone, activeMilestone) {
  if (metaMilestone && metaMilestone.number) return metaMilestone;
  if (activeMilestone && activeMilestone.number) return activeMilestone;
  return null;
}

/**
 * Classifica a ação a tomar para um PR conforme seu estado.
 * (CASO 4 — sync done precisa processar PR já mergeado por workflow/app.)
 *
 * @param {string} prState — 'OPEN' | 'MERGED' | 'CLOSED' | ...
 * @returns {{ action: 'merge' | 'reconcile' | null, ok: boolean, message?: string }}
 */
export function classifyPRAction(prState) {
  const state = String(prState ?? '').toUpperCase();
  if (state === 'OPEN') return { action: 'merge', ok: true };
  if (state === 'MERGED') return { action: 'reconcile', ok: true };
  return {
    action: null,
    ok: false,
    message: `PR em estado não processável: ${prState} (esperado OPEN ou MERGED)`,
  };
}
