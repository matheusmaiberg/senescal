/**
 * rules/senescal-lock.mjs — Hook #2 "funnel".
 *
 * TRAVA comandos git/gh CRUS de publicação e redireciona para o senescal.
 * Mantém o pipeline (issue → branch → PR → merge → board, com review assinado)
 * sem ser burlado — nem depois de uma compactação.
 *
 * Regras (tabela de redirecionamento):
 *   gh pr create     → senescal github sync pr
 *   gh pr merge      → senescal github sync done
 *   gh issue create  → senescal github make issue
 *   gh api <escrita> → senescal github sync pr/done, make issue, sync comment…
 *   git push         → senescal github sync pr / sync push
 *   git worktree add → senescal agent sync start
 *
 * Comandos que JÁ invocam o senescal são sempre permitidos (ele é dono
 * desses verbos). Log determinístico de git/gh cru: toda observação é
 * appendada em .senescal/git-gh-cru.log (mesmo se permitida).
 *
 * ═══════════════════════════════════════════════════════════════════════════
 * PARA AGENTES — COMO SE PORTAR:
 * ═══════════════════════════════════════════════════════════════════════════
 *
 * ✅ Comandos `senescal` NÃO são bloqueados por este hook — passam livremente.
 *    A linha `if (invokesSenescal(cmd)) return null;` garante bypass total.
 *
 * ❌ Este hook bloqueia APENAS git/gh CRU de publicação:
 *    - git push
 *    - gh pr create
 *    - gh pr merge
 *    - gh issue create
 *    - git worktree add
 *
 * ✅ Exemplos PERMITIDOS (passam por este hook sem bloqueio):
 *    - senescal github sync push
 *    - senescal github sync pr "fix"
 *    - senescal github sync done "fix"
 *    - senescal github make issue --title "..."
 *    - senescal agent sync start 42
 *    - senescal github check context
 *    - senescal list
 *    - git status / git log / git diff (read-only)
 *    - git add <arquivo> (stage específico)
 *    - git commit (em worktree isolada, não no dir principal em master)
 *
 * ❌ Exemplos BLOQUEADOS (use o equivalente senescal):
 *    - git push origin master         → use: senescal github sync push
 *    - gh pr create --title "..."     → use: senescal github sync pr "..."
 *    - gh pr merge 42                 → use: senescal github sync done "..."
 *    - git worktree add ../wt ...     → use: senescal agent sync start <issue>
 *
 * 💡 Se você recebeu deny deste hook: use o comando senescal sugerido na mensagem.
 *
 * Ver cheatsheet completo: .claude/hooks/HOOKS-CHEATSHEET.md
 * ═══════════════════════════════════════════════════════════════════════════
 */

import { parseCommand, commandSegments, invokesSenescal, observesRawGitGh, nextWordAfterSub } from '../conditions/command-matches.mjs';
import { logCruObservation } from '../actions/log.mjs';
import { deny } from '../actions/deny.mjs';

export const meta = {
  name: 'senescal-lock',
  events: ['PreToolUse'],
  priority: 100,
};

/** Tabela de redirecionamento (verbo cru → mensagem). */
const RULES_USE = {
  ghPrCreate: 'senescal github sync pr <substring-do-titulo>',
  ghPrMerge: 'senescal github sync done',
  ghIssueCreate: 'senescal github make issue …',
  ghApiWrite: 'senescal github sync pr/done, github make issue ou github sync comment (gh api de escrita — equivalente senescal conforme o endpoint)',
  gitPush: 'senescal github sync pr <substring>  (ou sync push)',
  worktreeAdd: 'senescal agent sync start <issue> (cria worktree REGISTRADA no radar de colisao)',
};

/**
 * Marcadores de heredoc abertos numa linha (`<<EOF`, `<<'EOF'`, `<<"EOF"`,
 * `<<-EOF`). `<<<` (here-string) NÃO é heredoc. O scanner ignora `<<` dentro
 * de aspas; marcador citado é lido cru (a máscara de aspas o apagaria).
 * @param {string} line
 * @returns {string[]}
 */
function heredocMarkersOnLine(line) {
  const markers = [];
  let quote = null;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (quote) {
      if (ch === quote) quote = null;
      continue;
    }
    if (ch === '"' || ch === "'") { quote = ch; continue; }
    if (ch !== '<' || line[i + 1] !== '<') continue;
    if (line[i + 2] === '<') { i += 2; continue; } // <<< here-string
    let j = i + 2;
    if (line[j] === '-') j++; // <<- (permite tab antes do terminador)
    while (line[j] === ' ' || line[j] === '\t') j++;
    let marker = null;
    if (line[j] === "'" || line[j] === '"') {
      const end = line.indexOf(line[j], j + 1);
      if (end > j + 1) { marker = line.slice(j + 1, end); j = end + 1; }
    } else {
      const m = /^[A-Za-z_][A-Za-z0-9_]*/.exec(line.slice(j));
      if (m) { marker = m[0]; j += marker.length; }
    }
    if (marker) { markers.push(marker); i = j - 1; }
  }
  return markers;
}

/**
 * Neutraliza os CORPOS de heredoc (linhas entre o operador e a linha só com o
 * marcador): corpo é payload, nunca comando — um literal `gh pr create` dentro
 * dele não pode disparar deny. A linha-header fica intacta (detectável).
 * Sem terminador: o resto é corpo, mas o header já emitido nunca é derrubado.
 * Local a esta rule — a semântica global do tokenizador não muda (#493).
 * @param {string} cmd
 * @returns {string}
 */
function stripHeredocBodies(cmd) {
  const pending = [];
  const out = [];
  for (const raw of String(cmd ?? '').split('\n')) {
    const line = raw.endsWith('\r') ? raw.slice(0, -1) : raw;
    if (pending.length) {
      if (line.trim() === pending[0]) pending.shift();
      out.push('');
      continue;
    }
    out.push(line);
    pending.push(...heredocMarkersOnLine(line));
  }
  return out.join('\n');
}

const GH_API_WRITE_METHODS = new Set(['POST', 'PATCH', 'PUT', 'DELETE']);

/**
 * Método explícito de um `gh api` (-X V | --method V | --method=V | -XV), ou null.
 * Repetido, vale o ÚLTIMO (semântica do pflag do gh) — `-X GET -X POST` é POST.
 */
function ghApiExplicitMethod(words) {
  let method = null;
  for (let i = 0; i < words.length; i++) {
    const w = words[i];
    if (w === '-X' || w === '--method') {
      if (words[i + 1]) method = words[i + 1].toUpperCase();
      continue;
    }
    const m = /^--method=(.+)$/.exec(w) || /^-X=(.+)$/.exec(w) || /^-X([A-Za-z]+)$/.exec(w);
    if (m) method = m[1].toUpperCase();
  }
  return method;
}

/** Tokens crus de um segmento (aspas preservadas; trecho citado = 1 token). */
function rawTokens(segment) {
  return String(segment ?? '').match(/"(?:[^"\\]|\\.)*"|'(?:[^']*)'|\S+/g) ?? [];
}

const GH_GLOBAL_VALUE_FLAGS = new Set(['-R', '--repo', '--hostname']);

/**
 * Subcomando EFETIVO do `gh`: pula as flags globais (-R/--repo/--hostname,
 * separadas consomem o próximo token; --flag=valor e -Rvalor não consomem;
 * -h/--help/--version são booleanas) e devolve o 1º posicional. Opera nos
 * tokens CRUS do segmento: neles o valor citado (`--repo "o/r"`) continua um
 * token, então o pulo é exato — nos `words` mascarados ele some e
 * `--repo api` (valor `api`, sem aspas) ficaria indistinguível de
 * `--repo "o/r" api`. Sem segmento cru (fallback), usa os `words`.
 * `gh repo view api` → 'repo' (nunca 'api' por adjacência).
 */
function ghEffectiveSub(seg, rawSegment) {
  const tokens = rawSegment ? rawTokens(rawSegment) : seg.words;
  let i = tokens[0] === 'gh' ? 1 : 0;
  for (; i < tokens.length; i++) {
    const w = tokens[i];
    if (GH_GLOBAL_VALUE_FLAGS.has(w)) { i++; continue; } // +1 do loop = consome o valor
    if (w.startsWith('--repo=') || w.startsWith('--hostname=') || /^-R.+/.test(w)) continue;
    if (w === '-h' || w === '--help' || w === '--version') continue;
    if (w.startsWith('-')) continue; // global desconhecida: pula só a flag
    return w;
  }
  return null;
}

/** `gh api` é escrita? Método de escrita explícito, ou -f/--field/--raw-field/--input (POST implícito do gh, salvo -X GET explícito). */
function isGhApiWrite(words) {
  const method = ghApiExplicitMethod(words);
  if (method !== null) return GH_API_WRITE_METHODS.has(method);
  return words.some((w) =>
    w === '--input' || w.startsWith('--input=') ||
    w === '--field' || w.startsWith('--field=') ||
    w === '--raw-field' || w.startsWith('--raw-field=') ||
    /^-[fF]/.test(w));
}

/**
 * Corpos de substituições de comando `$(...)` e por crases `` `...` `` que
 * EXECUTAM: fora de aspas simples (nelas, literal) e não escapados. Dentro de
 * aspas duplas o shell executa a substituição, mas o tokenizador mascara todo
 * o conteúdo citado — sem esta extração, `git commit -m "$(gh pr create ...)"`
 * (e a forma com crases, #522) escaparia do lock.
 * Local a esta rule (como o strip de heredoc, #493): a semântica global do
 * tokenizador não muda. Parênteses aninhados e aspas internas são respeitados
 * no `$(...)`; a crase fecha na próxima não escapada; abertura sem fechamento
 * não rende corpo confiável e é ignorada.
 * @param {string} cmd
 * @returns {string[]}
 */
function commandSubstitutionBodies(cmd) {
  const s = String(cmd ?? '');
  const bodies = [];
  let quote = null;
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (quote === "'") {
      if (ch === "'") quote = null;
      continue;
    }
    if (ch === '\\') { i++; continue; } // escapado: não abre aspas nem $(...)
    if (quote === null && (ch === '"' || ch === "'")) { quote = ch; continue; }
    if (quote === '"' && ch === '"') { quote = null; continue; }
    if (ch === '`') {
      // Crases EXECUTAM como $(...) (inclusive dentro de aspas duplas, onde o
      // tokenizador mascara o corpo) — fecha na próxima crase não escapada.
      let j = i + 1;
      for (; j < s.length; j++) {
        if (s[j] === '\\') { j++; continue; }
        if (s[j] === '`') break;
      }
      if (j >= s.length) break; // sem fechamento: nada confiável a extrair
      bodies.push(s.slice(i + 1, j));
      i = j;
      continue;
    }
    if (ch !== '$' || s[i + 1] !== '(') continue;
    let depth = 1;
    let innerQuote = null;
    let j = i + 2;
    for (; j < s.length; j++) {
      const c = s[j];
      if (innerQuote === "'") {
        if (c === "'") innerQuote = null;
        continue;
      }
      if (c === '\\') { j++; continue; }
      if (innerQuote === null && (c === '"' || c === "'")) { innerQuote = c; continue; }
      if (innerQuote === '"' && c === '"') { innerQuote = null; continue; }
      if (c === '(') depth++;
      else if (c === ')' && --depth === 0) break;
    }
    if (depth !== 0) break; // sem fechamento: nada confiável a extrair
    bodies.push(s.slice(i + 2, j));
    i = j;
  }
  return bodies;
}

/**
 * Decisão pura: devolve { use } do 1º verbo cru encontrado, ou null se permite.
 * @param {string} cmd
 * @returns {{ use: string } | null}
 */
export function decide(cmd) {
  const cleaned = stripHeredocBodies(cmd);
  // Substituições $(...) e por crases EXECUTAM o corpo (inclusive dentro de
  // aspas duplas, onde o tokenizador o mascara) — decide cada corpo antes do bypass senescal.
  for (const body of commandSubstitutionBodies(cleaned)) {
    const hit = decide(body);
    if (hit) return hit;
  }
  if (invokesSenescal(cleaned)) return null;
  const segs = parseCommand(cleaned);
  const raws = commandSegments(cleaned); // segmentos crus, mesma ordem (p/ ghEffectiveSub)
  for (let idx = 0; idx < segs.length; idx++) {
    const seg = segs[idx];
    if (seg.cmd === 'gh') {
      // Match por ADJACÊNCIA (não posição fixa): flags globais antes do
      // subcomando (`gh -R owner/repo pr create`) deslocam os índices e
      // bypassariam um check `words[2]` (review c1, W1).
      const hasPrCreate = seg.words.some((w, i) => w === 'pr' && seg.words[i + 1] === 'create');
      const hasPrMerge = seg.words.some((w, i) => w === 'pr' && seg.words[i + 1] === 'merge');
      const hasIssueCreate = seg.words.some((w, i) => w === 'issue' && seg.words[i + 1] === 'create');
      if (hasPrCreate) return { use: RULES_USE.ghPrCreate };
      if (hasPrMerge) return { use: RULES_USE.ghPrMerge };
      if (hasIssueCreate) return { use: RULES_USE.ghIssueCreate };
      if (ghEffectiveSub(seg, raws[idx]) === 'api' && isGhApiWrite(seg.words)) return { use: RULES_USE.ghApiWrite };
    }
    if (seg.cmd === 'git' && seg.sub === 'push') return { use: RULES_USE.gitPush };
    if (seg.cmd === 'git' && seg.sub === 'worktree' && nextWordAfterSub(seg) === 'add') return { use: RULES_USE.worktreeAdd };
  }
  return null;
}

export function matches(input) {
  if (input.tool_name !== 'Bash') return false;
  const cmd = String(input.tool_input?.command || '');
  return decide(cmd) !== null || observesRawGitGh(cmd);
}

export function execute(input, { rule }) {
  const cmd = String(input.tool_input?.command || '');
  const hit = decide(cmd);

  // Log determinístico (best-effort, isolado)
  logCruObservation(cmd, !!hit);

  if (!hit) return null; // git/gh cru permitido (senescal ou exceção)

  const message = rule?.message ||
    'Fluxo travado no senescal: comando cru de publicacao detectado. Use: {use}.';
  return deny(message.replace('{use}', hit.use));
}
