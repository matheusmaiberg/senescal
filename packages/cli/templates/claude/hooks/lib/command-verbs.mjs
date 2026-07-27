/**
 * hooks/lib/command-verbs.mjs — Tokenizador compartilhado ciente de aspas.
 *
 * Substitui os regex sobre o comando CRU nos 4 hooks (pretool-guard,
 * pretool-prismanage-lock, pretool-package-manager, posttool-clear-hint) por
 * parsing determinístico. Mata falsos positivos diários (literal em mensagem de
 * commit, pattern de grep, echo) E fecha a evasão `git -C <path>` que o guard
 * não enxergava. Zero deps — roda em hook (sem node_modules garantido).
 *
 * CASO SIMPLES (pergunta bloqueante da #163): par de aspas do mesmo tipo; `\"`
 * não fecha aspas duplas (escape). Casos patológicos (aninhamento profundo,
 * escapes em aspas simples — onde `\` é literal no shell) → conservador: mascara
 * até o fim. Não reinventamos um shell completo; um guard de segurança precisa
 * ser óbvio de auditar.
 */

/**
 * Regex-TEMPLATE dos marcadores de heredoc (`<<EOF`, `<<-EOF`, `<<'EOF'`,
 * `<<"EOF"`, `<<\EOF`) — nunca usada diretamente (regex `g` guarda
 * `lastIndex` mutável); heredocSpans() e findLineMarkers() clonam via
 * `new RegExp(MARKER_RE.source, MARKER_RE.flags)`, cada uma com seu próprio
 * estado. Reaproveitada tanto pro 1º marcador de cada heredoc quanto pro
 * RECONHECIMENTO POSITIVO de um 2º/3º marcador empilhado na mesma linha
 * (findLineMarkers) — ver review c3 da #259: a versão antiga usava uma
 * checagem de "qualquer `<<` que pareça suspeito" (lista negra) pra decidir
 * se havia um 2º heredoc; aqui a MESMA gramática que já reconhece o 1º
 * marcador corretamente decide se há um 2º — sem depender de detectar cada
 * disfarce (aspas, comentário, aritmética, escape) um por um.
 *
 * `(?<![\\<])` exclui here-string `<<<PALAVRA` (2º/3º `<` da tripla) E um
 * `<<` cujo 1º `<` está escapado por barra invertida (`\<<arquivo` — o `\`
 * torna o 1º `<` literal; o 2º é um redirect de entrada comum, NÃO heredoc;
 * review c3 ERROR 10). Delimitador bareword exige iniciar por letra/underscore
 * (identificadores reais de heredoc: EOF/END/PYEOF/...; nunca puramente
 * numéricos) — rejeita "2" como delimitador, fechando de graça o disfarce
 * aritmético `$((1<<2))` (review c3 ERROR 9) sem detectar aritmética
 * explicitamente. Delimitador CITADO (`<<'2'`/`<<"2"`) continua aceito sem
 * essa restrição — aspas já são sinal suficiente de intenção.
 */
const MARKER_RE = /(?<![\\<])<<(?!<)(-)?\s*(?:(['"])([A-Za-z_]\w*)\2|\\?([A-Za-z_]\w*))/g;

/**
 * Markers REAIS (fora de aspas, antes de qualquer `#`) numa ÚNICA linha, na
 * ordem em que aparecem — usada por heredocSpans pra achar heredocs
 * EMPILHADOS (`cmd <<A <<B`). Rastreia aspas/comentário POR POSIÇÃO
 * (percorre a linha char a char), NÃO por "mascarar tudo e então casar": essa
 * técnica apagaria o texto do delimitador de um 2º marcador CITADO (`<<'B'`
 * viraria `<<'  '`, perdendo o "B" necessário pra achar a linha de
 * fechamento depois). Usa uma instância PRÓPRIA de MARKER_RE (não a do
 * caller) — zero estado compartilhado entre a busca do 1º marcador
 * (heredocSpans) e a busca de marcadores adicionais aqui.
 * @param {string} line — texto entre o fim do 1º marcador e o fim da sua linha
 * @returns {Array<{stripTabs: boolean, delim: string}>}
 */
function findLineMarkers(line) {
  const re = new RegExp(MARKER_RE.source, MARKER_RE.flags);
  const markers = [];
  let quote = null;
  let i = 0;
  while (i < line.length) {
    const ch = line[i];
    if (quote) {
      if (quote === '"' && ch === '\\' && i + 1 < line.length) { i += 2; continue; }
      if (ch === quote) quote = null;
      i++;
      continue;
    }
    if (ch === '#') break; // comentário até o fim da linha — nada depois conta
    if (ch === '"' || ch === "'") { quote = ch; i++; continue; }
    if (ch === '<' && line[i + 1] === '<') {
      re.lastIndex = i;
      const m = re.exec(line);
      if (m && m.index === i) {
        const delim = m[3] ?? m[4];
        if (delim) markers.push({ stripTabs: m[1] === '-', delim });
        i = re.lastIndex;
        continue;
      }
    }
    i++;
  }
  return markers;
}

/**
 * Spans [start, end) de CORPO de heredoc (`<<EOF`, `<<-EOF`, `<<'EOF'`,
 * `<<"EOF"`, `<<\EOF`) na string ORIGINAL — do fim da linha do marcador até e
 * incluindo a linha delimitadora de fechamento. Corpo de heredoc é conteúdo
 * arbitrário (nunca comando) — mesma razão pela qual aspas são mascaradas.
 * Sem fechamento encontrado → mascara até o fim da string (mesmo espírito
 * conservador do "aspa sem par" já documentado em maskQuotes).
 *
 * Heredocs EMPILHADOS na mesma linha (`cmd <<A <<B`) são reconhecidos
 * POSITIVAMENTE via findLineMarkers (mesma gramática do 1º marcador) e têm o
 * corpo computado em SEQUÊNCIA: o corpo do 2º começa onde o corpo do 1º
 * termina — nunca "desiste e mascara tudo" só porque um `<<` qualquer
 * (aritmética, escape, decoy) aparece na linha do marcador (review c3, #259).
 *
 * Subconjunto deliberado (mesma filosofia do arquivo — "não reinventamos um
 * shell completo"): não lida com heredoc aninhado DENTRO de outro heredoc; um
 * marcador `<<PALAVRA` dentro de uma aspa que já estava aberta ANTES desta
 * linha (raríssimo) não é considerado — mesmo motivo que aspas sem par já são
 * tratadas de forma conservadora.
 * @param {string} cmd
 * @returns {Array<[number, number]>}
 */
export function heredocSpans(cmd) {
  const s = String(cmd ?? '');
  const spans = [];
  const markerRe = new RegExp(MARKER_RE.source, MARKER_RE.flags);
  let m;
  while ((m = markerRe.exec(s)) !== null) {
    const stripTabs = m[1] === '-';
    const delim = m[3] ?? m[4];
    if (!delim) continue;
    const afterMarker = markerRe.lastIndex;
    const firstNl = s.indexOf('\n', afterMarker);
    if (firstNl === -1) { spans.push([afterMarker, s.length]); break; }

    // Heredocs empilhados na MESMA linha: acha markers REAIS adicionais no
    // resto da linha via reconhecimento positivo (não é mais uma lista negra
    // de "<< suspeito").
    const restOfLine = s.slice(afterMarker, firstNl);
    const allMarkers = [{ stripTabs, delim }, ...findLineMarkers(restOfLine)];

    let searchFrom = firstNl + 1;
    let bodyEnd = s.length;
    let allClosed = true;
    for (const marker of allMarkers) {
      const closeRe = new RegExp(`^${marker.stripTabs ? '\\t*' : ''}${marker.delim}[ \\t]*$`, 'm');
      const rest = s.slice(searchFrom);
      const closeMatch = closeRe.exec(rest);
      if (!closeMatch) { bodyEnd = s.length; allClosed = false; break; }
      bodyEnd = searchFrom + closeMatch.index + closeMatch[0].length;
      searchFrom = bodyEnd;
    }

    spans.push([firstNl, bodyEnd]);
    markerRe.lastIndex = bodyEnd;
    if (!allClosed) break;
  }
  return spans;
}

/**
 * Mascara o conteúdo entre aspas (simples/duplas) por espaços, PRESERVANDO
 * índices (1 char → 1 char). Aspas delimitadoras permanecem; o conteúdo some.
 * `\"` dentro de aspas duplas NÃO fecha (escape consome o próximo char). Aspa
 * sem par → mascara até o fim (conservador). Em aspas simples, `\` é literal
 * (shell) — não vimos isso como escape. Corpo de heredoc (`<<EOF`/`<<-EOF`/
 * `<<'EOF'`/`<<"EOF"`) também é mascarado por espaços (ver heredocSpans) —
 * evita que uma linha de texto dentro do heredoc vire um segmento de comando
 * próprio (bypass corrigido nesta função).
 * @param {string} cmd
 * @returns {string} mesmo comprimento; separadores dentro de aspas ficam ocultos
 */
export function maskQuotes(cmd) {
  const s = String(cmd ?? '');
  const heredocMask = new Uint8Array(s.length);
  for (const [start, end] of heredocSpans(s)) {
    for (let i = start; i < end && i < s.length; i++) heredocMask[i] = 1;
  }
  const out = new Array(s.length);
  let quote = null; // '"' | "'" | null
  for (let i = 0; i < s.length; i++) {
    if (heredocMask[i]) { out[i] = ' '; continue; }
    const ch = s[i];
    if (quote === '"') {
      if (ch === '\\' && i + 1 < s.length) { out[i] = ' '; out[i + 1] = ' '; i++; continue; }
      if (ch === '"') { quote = null; out[i] = ch; continue; }
      out[i] = ' '; continue;
    }
    if (quote === "'") {
      if (ch === "'") { quote = null; out[i] = ch; continue; }
      out[i] = ' '; continue;
    }
    if (ch === '"' || ch === "'") { quote = ch; out[i] = ch; continue; }
    out[i] = ch;
  }
  return out.join('');
}

// Separadores de shell entre comandos encadeados. Parênteses de subshell contam
// como fronteira (pega `(git push)`). Flag `g`: .replace percorre TODAS as
// ocorrências (sem ela só a primeira casa — `(npm i)` virava `npm i)`).
const SEGMENT_SEPARATORS = /[\n;&|()]+/g;

/**
 * Segmentos de comando: divide a versão MASCARADA por separadores de shell e
 * devolve os trechos CORRESPONDENTES do ORIGINAL, trimados e não-vazios. Um
 * separador dentro de aspas NUNCA divide (a máscara o escondeu).
 * @param {string} cmd
 * @returns {string[]}
 */
export function commandSegments(cmd) {
  const original = String(cmd ?? '');
  const masked = maskQuotes(original);
  const segs = [];
  let last = 0;
  masked.replace(SEGMENT_SEPARATORS, (m, offset) => {
    segs.push(original.slice(last, offset));
    last = offset + m.length;
    return m;
  });
  segs.push(original.slice(last));
  return segs.map((s) => s.trim()).filter((s) => s.length > 0);
}

// Flags globais do git que antecedem o subcomando e consomem o próximo token.
const GIT_VALUE_FLAGS = new Set(['-C', '-c', '--git-dir', '--work-tree']);

/**
 * Estrutura de um segmento. Para `git`, resolve o SUBCOMANDO real saltando
 * flags globais (-C/-c/--git-dir/--work-tree/--no-pager) e seus valores; captura
 * `gitDirTarget` quando há `-C <path>` ou `--git-dir=<path>` (a evasão). Para
 * não-git, `sub` é a 2ª palavra. `words` vem do segmento MASCARADO (literais
 * entre aspas viram espaços — não vazam para o verbo).
 * @param {string} segment
 * @returns {{ cmd: string, sub: string|null, gitDirTarget: string|null, words: string[], raw: string }|null} null p/ vazio
 */
export function segmentVerb(segment) {
  const seg = String(segment ?? '').trim();
  if (!seg) return null;
  const words = maskQuotes(seg).split(/\s+/).filter((w) => w.length > 0);
  const cmd = words[0] ?? null;
  if (!cmd) return null;

  let sub = null;
  let gitDirTarget = null;

  if (cmd === 'git') {
    for (let i = 1; i < words.length; i++) {
      const w = words[i];
      const inline = w.match(/^(--git-dir|--work-tree)=(.*)$/);
      if (inline) {
        if (inline[1] === '--git-dir' && gitDirTarget === null) gitDirTarget = inline[2];
        continue;
      }
      if (GIT_VALUE_FLAGS.has(w)) {
        const val = words[i + 1];
        if (val !== undefined) {
          if (w === '-C' && gitDirTarget === null) gitDirTarget = val;
          i++; // consome o valor (path / k=v)
        }
        continue;
      }
      if (w.startsWith('-')) continue; // flag sem valor (--no-pager, -p, …)
      sub = w; // primeira palavra posicional = subcomando
      break;
    }
  } else {
    sub = words[1] ?? null;
  }

  return { cmd, sub, gitDirTarget, words, raw: seg };
}

/** Todos os segmentos parseados de um comando (nulls descartados). */
export function parseCommand(cmd) {
  return commandSegments(cmd).map(segmentVerb).filter((s) => s !== null);
}

/**
 * Palavra imediatamente APÓS o subcomando de um segmento (ex.: `add` em
 * `git worktree add`). Útil quando o verbo de interesse é o token após o sub.
 * @returns {string|null}
 */
export function nextWordAfterSub(seg) {
  if (!seg || !seg.sub) return null;
  const idx = seg.words.indexOf(seg.sub);
  return idx >= 0 ? (seg.words[idx + 1] ?? null) : null;
}

/**
 * Algum segmento invoca o prismanage? Formas reconhecidas: ver
 * prismanageTokens (prismanage, node …/prismanage.mjs, pnpm exec/dlx/
 * fallthrough). Literais entre aspas NÃO contam (mascarados).
 * @param {string} cmd
 * @returns {boolean}
 */
export function invokesPrismanage(cmd) {
  return parseCommand(cmd).some((s) => prismanageTokens(s) !== null);
}

/**
 * O comando OBSERVA uma chamada CRUA a `git` ou `gh` — algum segmento cujo verbo
 * real (fora de aspas) é `git` ou `gh`? Fonte ÚNICA da detecção para o log
 * determinístico de git/gh cru (`.prismanage/git-gh-cru.log`, issue #189):
 * o lock hook reusa isto em vez de duplicar regex.
 *
 * Literais entre aspas (echo/commit/grep) NÃO contam — o tokenizador já os
 * mascara antes de segmentar. Invocações do prismanage (`prismanage …`,
 * `node …/prismanage.mjs`, `pnpm exec prismanage`) têm `cmd` ≠ git/gh → `false`
 * naturalmente, pois o prismanage é dono desses verbos (não é chamada crua).
 * @param {string} cmd
 * @returns {boolean}
 */
export function observesRawGitGh(cmd) {
  return parseCommand(cmd).some((s) => s.cmd === 'git' || s.cmd === 'gh');
}

/**
 * Tokens do prismanage num segmento (os args APÓS o binário), ou null se o
 * segmento não invoca o prismanage. Fonte ÚNICA das formas reconhecidas
 * (consumida por invokesPrismanage e isPrismanageInvocation — DRY):
 *
 *   - `prismanage <args…>`                        → args a partir do 2º token
 *   - `node <path>/prismanage.mjs <args…>`        → args após o script
 *   - `pnpm exec prismanage <args…>`              → args após o bin (review #174 E1)
 *   - `pnpm dlx prismanage[@ver] <args…>`         → args após o bin (review #174 E1)
 *   - `pnpm prismanage <args…>` (bin fallthrough) → args após o bin (review #174 E1)
 *
 * As formas pnpm toleram flags intercaladas (`pnpm -s exec prismanage …`).
 * pnpm é o manager sancionado do repo — e o hint de deny do
 * pretool-package-manager sugere "pnpm exec <cmd>" a quem for bloqueado no
 * npx; essas formas EXECUTAM o binário real, então precisam contar como
 * invocação (senão viram bypass dos guards que se apoiam neste helper).
 *
 * @param {{ cmd: string, words: string[] }|null} seg — segmento de segmentVerb
 * @returns {string[]|null}
 */
export function prismanageTokens(seg) {
  if (!seg) return null;
  if (seg.cmd === 'prismanage') return seg.words.slice(1);
  if (seg.cmd === 'node' && seg.words.some((w) => /prismanage\.mjs$/i.test(w))) {
    return seg.words.slice(2);
  }
  if (seg.cmd === 'pnpm') {
    let i = 1;
    while (i < seg.words.length && seg.words[i].startsWith('-')) i++; // flags do pnpm
    if (seg.words[i] === 'exec' || seg.words[i] === 'dlx') {
      i++;
      while (i < seg.words.length && seg.words[i].startsWith('-')) i++; // flags do exec/dlx
    }
    const bin = seg.words[i];
    if (bin === 'prismanage' || /^prismanage@/.test(bin ?? '')) return seg.words.slice(i + 1);
  }
  return null;
}

/**
 * O comando é uma invocação `prismanage <requiredArgs…>` REAL — sem flags de
 * não-execução (--help/--dry-run)? Formas aceitas: ver prismanageTokens
 * (inclui os wrappers pnpm exec/dlx/fallthrough). `requiredArgs` devem
 * aparecer consecutivos no início dos tokens após o binário.
 * @param {string} cmd
 * @param {string[]} requiredArgs — subcomandos consecutivos esperados (ex.: ['github','sync','done'])
 * @param {{ excludeFlags?: string[] }} [opts] — flags que invalidam (não é execução real)
 * @returns {boolean}
 */
export function isPrismanageInvocation(cmd, requiredArgs, { excludeFlags = [] } = {}) {
  for (const s of parseCommand(cmd)) {
    const tokens = prismanageTokens(s);
    if (tokens === null) continue;
    if (excludeFlags.length && tokens.some((t) => excludeFlags.includes(t))) continue;
    let ok = true;
    for (let i = 0; i < requiredArgs.length; i++) {
      if (tokens[i] !== requiredArgs[i]) { ok = false; break; }
    }
    if (ok) return true;
  }
  return false;
}
