/**
 * lib/issues.mjs — Config + helpers para criação automática de issues GitHub.
 *
 * FONTE ÚNICA da convenção de issues = bloco `issues` em manage.config.json (lido via
 * ctx.config). Centralizar aqui deixa o comportamento do prismanage config-driven e
 * independente por projeto (basta mudar o bloco `issues` noutro repo).
 *
 * Os check plugins retornam objetos `{ ok, message, severity, fix_hint, details,
 * open_questions }` — `issueBody` transforma esse resultado num corpo Markdown rico
 * para abertura via `gh issue create`.
 */

/** Defaults seguros — espelham o bloco `issues` em manage.config.json. */
export const ISSUES_DEFAULTS = {
  labels: {
    error: 'bug',
    warn: 'enhancement',
    info: 'documentation',
  },
  default_assignee: '',
  title_prefix: '',
};

/**
 * Lê o bloco `issues` de manage.config.json (via ctx.config) mesclado com defaults.
 * Padrão idêntico a specsConfig/gitConfig/agentConfig.
 * @param {object} ctx
 * @returns {typeof ISSUES_DEFAULTS}
 */
export function issuesConfig(ctx) {
  return { ...ISSUES_DEFAULTS, ...(ctx?.config?.issues ?? {}) };
}

/**
 * Gera um corpo Markdown rico para uma issue GitHub a partir de um resultado de
 * check plugin. Função pura — sem side effects, sem I/O.
 *
 * @param {{ ok: boolean, message: string, severity: string, fix_hint?: string|null, details?: string[], open_questions?: string[] }} result
 * @param {{ plugin?: string|null, repo?: { owner: string, name: string }|null }} options
 * @returns {string}
 */
export function issueBody(result, { plugin = null, repo = null } = {}) {
  const { message, severity, fix_hint, details = [], open_questions = [] } = result;

  const lines = [];

  // ─── Contexto ───────────────────────────────────────────────────────────────
  lines.push('## Contexto');
  lines.push('');

  const pluginPart = plugin ? `\`prismanage ${plugin}\`` : null;
  const repoPart = repo ? `\`${repo.owner}/${repo.name}\`` : null;

  if (pluginPart && repoPart) {
    lines.push(`Detectado por ${pluginPart} em ${repoPart}.`);
  } else if (pluginPart) {
    lines.push(`Detectado por ${pluginPart}.`);
  } else if (repoPart) {
    lines.push(`Detectado em ${repoPart}.`);
  } else {
    lines.push('Detectado pelo prismanage.');
  }

  lines.push('');
  lines.push(`**Severidade:** \`${severity}\` (error | warn)`);

  // ─── Problema ───────────────────────────────────────────────────────────────
  lines.push('');
  lines.push('## Problema');
  lines.push('');
  lines.push(message);

  // ─── Detalhes ───────────────────────────────────────────────────────────────
  if (details && details.length > 0) {
    lines.push('');
    lines.push('## Detalhes');
    lines.push('');
    for (const item of details) {
      lines.push(`- ${item}`);
    }
  }

  // ─── Como resolver ──────────────────────────────────────────────────────────
  if (fix_hint) {
    lines.push('');
    lines.push('## Como resolver');
    lines.push('');
    lines.push(fix_hint);
  }

  // ─── Perguntas em aberto ────────────────────────────────────────────────────
  if (open_questions && open_questions.length > 0) {
    lines.push('');
    lines.push('## Perguntas em aberto');
    lines.push('');
    for (const q of open_questions) {
      lines.push(`- ${q}`);
    }
  }

  return lines.join('\n');
}
