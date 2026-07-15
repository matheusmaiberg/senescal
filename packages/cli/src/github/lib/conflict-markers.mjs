/**
 * github/lib/conflict-markers.mjs — Detecção de marcadores de conflito de merge.
 *
 * CAMADA 2 do endurecimento contra a regressão de 2026-07 (PRs #102→#107 com
 * sync/pr.mjs contendo marcadores `<<<<<<<` commitados): o gate de merge
 * (github sync done) confia no `mergeable` do GitHub, que só detecta conflito
 * NÃO-resolvido no momento do merge — marcadores commitados como TEXTO dão
 * `mergeable: MERGEABLE` e passam direto. Este módulo escaneia o diff do PR por
 * bookends de conflito INTRODUZIDOS pelo PR, antes do merge.
 *
 * Sinal confiável: bookends `<<<<<<<`/`>>>>>>>` e diff3 `|||||||` (7 chars no
 * início da linha) NUNCA aparecem em conteúdo legítimo em nenhuma linguagem. O
 * separador `=======` é redundante (um conflito real sempre tem os bookends) e é
 * omitido aqui para evitar falso-positivo em régua setext de Markdown.
 *
 * Funções PURAS — sem rede, sem fs. O network (`gh pr diff`) fica em sync/done.mjs,
 * mantendo este módulo trivial de testar (node --test, sem deps).
 */

// Bookend/diff3 numa linha ADICIONADA do diff (prefix `+`).
const ADDED_MARKER = /^\+(<<<<<<<|>>>>>>>|\|\|\|\|\|\|\|)( |$)/;

/**
 * Escaneia um diff unificado por marcadores de conflito em linhas ADICIONADAS.
 *
 * Só flaggea linhas `+` (introduzidas pelo PR) — ignora contexto (` `) e
 * removidas (`-`) — para não disparar em marcadores pré-existentes na base.
 * Cabeçalhos de arquivo (`+++ b/...`) são excluídos (segundo char também é `+`).
 *
 * @param {string} diff Texto do diff unificado (ex.: saída de `gh pr diff`).
 * @returns {Array<{ line: number, text: string }>} Ocorrências: linha do diff + texto do marcador.
 */
export function scanDiffForConflictMarkers(diff) {
  const lines = String(diff ?? '').split(/\r?\n/);
  const hits = [];
  for (let i = 0; i < lines.length; i++) {
    const dl = lines[i];
    // só linhas adicionadas; `+++` é cabeçalho de arquivo, não conteúdo adicionado.
    if (dl.charAt(0) === '+' && dl.charAt(1) !== '+' && ADDED_MARKER.test(dl)) {
      hits.push({ line: i + 1, text: dl.slice(1).trim() });
    }
  }
  return hits;
}
