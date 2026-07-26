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

/** Mascara SÓ aspas simples/duplas (sem heredoc) — usado internamente por
 * heredocSpans pra sanitizar `restOfLine` (o resto da linha do marcador)
 * antes de checar por um 2º `<<` — evita que um `<<` DENTRO de uma aspa
 * (`grep "a<<b"`) ou depois de um comentário (`# nota: a<<b`) dispare o
 * branch conservador por engano. Não pode ser a `maskQuotes` exportada (essa
 * já inclui heredocSpans — dependência circular); versão isolada, sem
 * heredoc, só pra este uso pontual. */
function maskQuotesOnly(s) {
  const str = String(s ?? '');
  const out = new Array(str.length);
  let quote = null;
  for (let i = 0; i < str.length; i++) {
    const ch = str[i];
    if (quote === '"') {
      if (ch === '\\' && i + 1 < str.length) { out[i] = ' '; out[i + 1] = ' '; i++; continue; }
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

/** Trunca no 1º `#` FORA de aspas (comentário de shell até o fim da linha) —
 * usado só na sanitização de `restOfLine` em heredocSpans (ver acima). */
function stripLineComment(s) {
  const str = String(s ?? '');
  const idx = maskQuotesOnly(str).indexOf('#');
  return idx === -1 ? str : str.slice(0, idx);
}

/**
 * Spans [start, end) de CORPO de heredoc (`<<EOF`, `<<-EOF`, `<<'EOF'`,
 * `<<"EOF"`) na string ORIGINAL — do fim do marcador (inclusive a quebra de
 * linha seguinte) até e incluindo a linha delimitadora de fechamento. Corpo de
 * heredoc é conteúdo arbitrário (nunca comando) — mesma razão pela qual aspas
 * são mascaradas. Sem fechamento encontrado → mascara até o fim da string
 * (mesmo espírito conservador do "aspa sem par" já documentado em maskQuotes).
 *
 * Subconjunto deliberado (mesma filosofia do arquivo — "não reinventamos um
 * shell completo"): delimitador só `\w+` (cobre EOF/END/PYEOF/etc., a esmagadora
 * maioria dos casos reais); não lida com heredoc aninhado dentro de outro
 * heredoc; um marcador `<<PALAVRA` dentro de uma aspa comum (raríssimo, ex.:
 * `echo "exemplo: <<EOF"`) pode gerar falso-positivo de span — aceito pelo
 * mesmo motivo que aspas sem par já são tratadas de forma conservadora.
 * @param {string} cmd
 * @returns {Array<[number, number]>}
 */
export function heredocSpans(cmd) {
  const s = String(cmd ?? '');
  const spans = [];
  // (?<!<)...(?!<) exclui here-string `<<<PALAVRA` (não é heredoc — termina
  // na mesma linha, nunca tem linha delimitadora de fechamento). `\\?(\w+)`
  // aceita a forma `<<\EOF` (barra antes do delimitador sem aspas).
  const markerRe = /(?<!<)<<(?!<)(-)?\s*(?:(['"])(\w+)\2|\\?(\w+))/g;
  let m;
  while ((m = markerRe.exec(s)) !== null) {
    const stripTabs = m[1] === '-';
    const delim = m[3] ?? m[4];
    if (!delim) continue;
    const afterMarker = markerRe.lastIndex;
    const firstNl = s.indexOf('\n', afterMarker);
    if (firstNl === -1) { spans.push([afterMarker, s.length]); break; }
    // 2º marcador `<<` na MESMA linha (heredocs empilhados: `cmd <<A <<B`) —
    // conservador: não tentamos parear corpo->marcador em sequência (heredocs
    // múltiplos por linha são raros); mascara DEPOIS da linha do marcador até
    // o fim da string (mesmo ponto de início do caso normal, `firstNl`) —
    // NUNCA mascarar o "resto da linha" em si (pode conter comando real
    // depois de um `|`, como `<<B | gh pr create ...`); só o que vem DEPOIS
    // da linha do marcador é, por construção, sempre corpo de heredoc.
    const restOfLine = stripLineComment(s.slice(afterMarker, firstNl));
    const restOfLineMasked = maskQuotesOnly(restOfLine);
    if (/(?<!<)<<(?!<)/.test(restOfLineMasked)) { spans.push([firstNl, s.length]); break; }
    const searchFrom = firstNl + 1;
    const closeRe = new RegExp(`^${stripTabs ? '\\t*' : ''}${delim}[ \\t]*$`, 'm');
    const rest = s.slice(searchFrom);
    const closeMatch = closeRe.exec(rest);
    const bodyEnd = closeMatch ? searchFrom + closeMatch.index + closeMatch[0].length : s.length;
    spans.push([firstNl, bodyEnd]);
    markerRe.lastIndex = bodyEnd;
    if (!closeMatch) break;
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
