/**
 * github/lib/markers.mjs — Util canônico de marcador HTML invisível `<!-- prismanage:... -->`
 *
 * Todo estado idempotente do domínio github/ (diário, review, spec) é ancorado
 * num comentário HTML invisível no formato:
 *
 *   <!-- prismanage:<namespace>[ <token>][ <chave>=<valor> ...] -->
 *
 * Exemplos reais já em produção (formatos ON-DISK, preservados byte-a-byte):
 *   <!-- prismanage:journal -->
 *   <!-- prismanage:review c1 -->
 *   <!-- prismanage:spec spec=view-layer role=parent -->
 *   <!-- prismanage:spec spec=view-layer tg=TG-01 -->
 *   <!-- prismanage:spec spec=view-layer role=sub -->
 *
 * Este módulo é o ÚNICO lugar que sabe construir/reconhecer/parsear esse
 * formato. ZERO migração de dados: buildMarker() reproduz os 3 formatos
 * acima byte-idênticos aos literais que existiam antes da extração.
 *
 * Funções puras — sem rede, sem fs, sem importações de config.
 */

// ─── Helpers internos ─────────────────────────────────────────────────────────

/**
 * Escapa metacaracteres de regex num literal — usado apenas para o NAMESPACE
 * (string fixa, controlada pelo chamador: 'journal', 'review', 'spec', ...).
 * NUNCA usado para valores de atributo (ex.: nome de feature) — esses são
 * comparados por igualdade de string EXATA em parseMarker/hasMarker, nunca
 * interpolados numa regex. Isso evita dois problemas:
 *   1. Crash com metacaracteres em valores (ex.: feature "c++").
 *   2. Cross-match de prefixo (ex.: "view" casando o marcador de "view-layer"
 *      só porque um regex de substring foi usado em vez de igualdade exata).
 * @param {string} str
 * @returns {string}
 */
function escapeRegex(str) {
  return String(str).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

// ─── buildMarker ────────────────────────────────────────────────────────────

/**
 * Constrói o literal do marcador para um namespace.
 *
 * `token` é um segmento "cru" (sem `chave=valor`), preservado tal como está —
 * usado por `review` (`c<N>`). `attrs` é um objeto `{ chave: valor }`
 * serializado na ORDEM DE INSERÇÃO (JS garante ordem de inserção para chaves
 * não-numéricas) como `chave=valor` — usado por `spec` (`spec=<feature>
 * role=parent`, etc). `journal` não usa nem token nem attrs.
 *
 * @param {string} namespace — ex.: 'journal', 'review', 'spec'
 * @param {{ token?: string|number, attrs?: Record<string, string> }} [opts]
 * @returns {string} ex.: '<!-- prismanage:journal -->'
 */
export function buildMarker(namespace, { token, attrs } = {}) {
  const segments = [`prismanage:${namespace}`];
  if (token !== undefined && token !== null) segments.push(String(token));
  if (attrs) {
    for (const [key, value] of Object.entries(attrs)) {
      segments.push(`${key}=${value}`);
    }
  }
  return `<!-- ${segments.join(' ')} -->`;
}

// ─── markerRegex ────────────────────────────────────────────────────────────

/**
 * Constrói a regex de reconhecimento de um marcador do namespace dado.
 *
 * Sem `token`: casa QUALQUER marcador do namespace, capturando o resto do
 * conteúdo (token cru e/ou attrs) no grupo 1 — usado por parseMarker.
 * Com `token`: casa SOMENTE o marcador com aquele token exato (comparação
 * metachar-safe: o token é escapado antes de entrar na regex).
 *
 * O namespace em si também é escapado — defesa em profundidade, já que hoje
 * os namespaces são sempre literais fixos ('journal', 'review', 'spec').
 *
 * @param {string} namespace
 * @param {{ token?: string|number }} [opts]
 * @returns {RegExp}
 */
export function markerRegex(namespace, { token } = {}) {
  const ns = escapeRegex(`prismanage:${namespace}`);
  if (token !== undefined && token !== null) {
    const tok = escapeRegex(String(token));
    return new RegExp(`<!--\\s*${ns}\\s+${tok}\\s*-->`, 'i');
  }
  return new RegExp(`<!--\\s*${ns}(?:\\s+([^>]*?))?\\s*-->`, 'i');
}

// ─── parseMarker ────────────────────────────────────────────────────────────

/**
 * Encontra o PRIMEIRO marcador do namespace dado em `text` e faz parse do seu
 * conteúdo em token(s) crus + attrs (`chave=valor`).
 *
 * Nenhum valor de atributo é interpolado em regex — o conteúdo do marcador é
 * dividido por espaço e cada segmento é classificado como `chave=valor`
 * (contém `=`) ou token cru (não contém). A comparação de valores (ex.:
 * `attrs.spec === wanted`) é responsabilidade do chamador, sempre por
 * igualdade de string exata — nunca regex.
 *
 * @param {string} namespace
 * @param {string} text
 * @returns {{ namespace: string, token: string|null, tokens: string[], attrs: Record<string,string>, raw: string }|null}
 *   `null` se nenhum marcador do namespace for encontrado.
 */
export function parseMarker(namespace, text) {
  if (typeof text !== 'string') return null;
  const m = markerRegex(namespace).exec(text);
  if (!m) return null;

  const raw = (m[1] ?? '').trim();
  const parts = raw.length ? raw.split(/\s+/) : [];
  const attrs = {};
  const tokens = [];
  for (const part of parts) {
    const eq = part.indexOf('=');
    if (eq === -1) {
      tokens.push(part);
    } else {
      attrs[part.slice(0, eq)] = part.slice(eq + 1);
    }
  }
  return { namespace, token: tokens[0] ?? null, tokens, attrs, raw };
}

// ─── hasMarker ──────────────────────────────────────────────────────────────

/**
 * Verifica se `text` contém um marcador do namespace dado.
 *
 * Sem `opts.token`: presença de QUALQUER marcador do namespace.
 * Com `opts.token`: presença do marcador com aquele token exato.
 *
 * @param {string} namespace
 * @param {string} text
 * @param {{ token?: string|number }} [opts]
 * @returns {boolean}
 */
export function hasMarker(namespace, text, opts) {
  if (typeof text !== 'string') return false;
  return markerRegex(namespace, opts).test(text);
}
