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
 * Mascara o conteúdo entre aspas (simples/duplas) por espaços, PRESERVANDO
 * índices (1 char → 1 char). Aspas delimitadoras permanecem; o conteúdo some.
 * `\"` dentro de aspas duplas NÃO fecha (escape consome o próximo char). Aspa
 * sem par → mascara até o fim (conservador). Em aspas simples, `\` é literal
 * (shell) — não vimos isso como escape.
 * @param {string} cmd
 * @returns {string} mesmo comprimento; separadores dentro de aspas ficam ocultos
 */
export function maskQuotes(cmd) {
  const s = String(cmd ?? '');
  const out = new Array(s.length);
  let quote = null; // '"' | "'" | null
  for (let i = 0; i < s.length; i++) {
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
 * @returns {{ cmd: string, sub: string|null, gitDirTarget: string|null, words: string[] }|null} null p/ vazio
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

  return { cmd, sub, gitDirTarget, words };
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
 * Algum segmento invoca o prismanage? (`prismanage …` ou
 * `node <path>/prismanage.mjs …`). Literais entre aspas NÃO contam (mascarados).
 * @param {string} cmd
 * @returns {boolean}
 */
export function invokesPrismanage(cmd) {
  return parseCommand(cmd).some(
    (s) =>
      s.cmd === 'prismanage' ||
      (s.cmd === 'node' && s.words.some((w) => /prismanage\.mjs$/i.test(w))),
  );
}

/**
 * O comando é uma invocação `prismanage <requiredArgs…>` REAL — sem flags de
 * não-execução (--help/--dry-run)? Aceita `prismanage …` e
 * `node <path>/prismanage.mjs …`. `requiredArgs` devem aparecer consecutivos no
 * início dos tokens após o binário.
 * @param {string} cmd
 * @param {string[]} requiredArgs — subcomandos consecutivos esperados (ex.: ['github','sync','done'])
 * @param {{ excludeFlags?: string[] }} [opts] — flags que invalidam (não é execução real)
 * @returns {boolean}
 */
export function isPrismanageInvocation(cmd, requiredArgs, { excludeFlags = [] } = {}) {
  for (const s of parseCommand(cmd)) {
    let tokens;
    if (s.cmd === 'prismanage') tokens = s.words.slice(1);
    else if (s.cmd === 'node' && s.words.some((w) => /prismanage\.mjs$/i.test(w))) tokens = s.words.slice(2);
    else continue;
    if (excludeFlags.length && tokens.some((t) => excludeFlags.includes(t))) continue;
    let ok = true;
    for (let i = 0; i < requiredArgs.length; i++) {
      if (tokens[i] !== requiredArgs[i]) { ok = false; break; }
    }
    if (ok) return true;
  }
  return false;
}
