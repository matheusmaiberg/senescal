#!/usr/bin/env node
/**
 * pretool-prismanage-lock.mjs — Hook PreToolUse (matcher: Bash) — #2 "funnel".
 *
 * TRAVA comandos git/gh CRUS de publicacao e redireciona para o prismanage,
 * para que o pipeline (issue -> branch -> PR -> merge -> board, com review
 * assinado) nao seja burlado — nem depois de uma compactacao que faz o agente
 * "esquecer" o fluxo. Quem nega e o harness, nao o modelo: e deterministico.
 *
 * Desacoplado: roda AO LADO de pretool-guard.mjs (outra responsabilidade:
 * arvore suja) e pretool-package-manager.mjs (gerenciador de pacote), sem
 * depender deles. PERMITE qualquer comando que ja invoque o prismanage.
 * Fail-open: erro -> exit 0.
 *
 * PRECISÃO (#163, SFF-020): decisao por SEGMENTO via tokenizador compartilhado
 * (hooks/lib/command-verbs.mjs). Literais em mensagem de commit, pattern de grep
 * ou echo NUNCA disparam — aspas sao mascaradas ANTES de segmentar (regressao
 * viva documentada na memoria `pretool-lock-commit-message`).
 *
 * LOG DETERMINISTICO (#189): todo comando git/gh CRU observado (bloqueado OU
 * permitido) e appendado em `.prismanage/git-gh-cru.log` (ancorado na worktree
 * PRINCIPAL, como o mailbox agent-comms). O passo 9 do AGENTS.md LE esse log em
 * vez de depender da memoria da sessao. E best-effort E ISOLADO: erro de escrita
 * e engolido e NUNCA vira o deny/allow (nem cai no catch de fail-open, que
 * transformaria um deny em allow). O log so ADICIONA — a decisao fica intacta.
 */

import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { invokesPrismanage, observesRawGitGh, parseCommand, nextWordAfterSub } from './lib/command-verbs.mjs';

// Tabela de uso (redirecionamento verbo cru -> prismanage). A decisao decide()
// referencia estas chaves; remover/ajustar uma linha aqui desliga aquela trava.
export const RULES_USE = {
  ghPrCreate: 'prismanage github sync pr <substring-do-titulo>',
  ghPrMerge: 'prismanage github sync done',
  ghIssueCreate: 'prismanage github make issue …',
  gitPush: 'prismanage github sync pr <substring>  (ou sync push)',
  worktreeAdd: 'prismanage agent sync start <issue> (cria worktree REGISTRADA no radar de colisao)',
};

// Endpoints REST equivalentes aos verbos já travados — `gh api` é outro
// caminho pro MESMO efeito (criar/mergear PR, criar issue), sem passar pelo
// subcomando de alto nível que decide() já reconhece.
const GH_API_MUTATIONS = [
  { methods: new Set(['POST']),                path: /^\/?repos\/[^/]+\/[^/]+\/pulls$/,             use: 'ghPrCreate' },
  { methods: new Set(['PUT', 'POST', 'PATCH']), path: /^\/?repos\/[^/]+\/[^/]+\/pulls\/\d+\/merge$/, use: 'ghPrMerge' },
  { methods: new Set(['POST']),                path: /^\/?repos\/[^/]+\/[^/]+\/issues$/,             use: 'ghIssueCreate' },
];

// Flags de `gh api` que consomem o PRÓXIMO token como valor — usado só pra não
// confundir o VALOR de uma flag com o endpoint posicional.
const API_VALUE_FLAGS = new Set(['-X', '--method', '-H', '--header', '-f', '-F', '--raw-field', '--field', '--jq', '--template', '--hostname']);

/** Verbo HTTP de uma chamada `gh api` — GET é o default do gh quando ausente. */
function apiHttpMethod(words) {
  for (let i = 0; i < words.length; i++) {
    const w = words[i];
    if (w === '--method' && words[i + 1]) return words[i + 1].toUpperCase();
    const longInline = w.match(/^--method=(.+)$/);
    if (longInline) return longInline[1].toUpperCase();
    if (w === '-X' && words[i + 1]) return words[i + 1].toUpperCase();
    const glued = w.match(/^-X(.+)$/); // -XPOST colado (idioma curl/gh, sem espaço nem =)
    if (glued) return glued[1].toUpperCase();
  }
  return 'GET';
}

/** 1º argumento posicional (o endpoint) de uma chamada `gh api ...`. */
function apiEndpoint(words) {
  for (let i = 2; i < words.length; i++) { // words[0]='gh', words[1]='api'
    const w = words[i];
    if (/^--?[A-Za-z-]+=/.test(w)) continue; // flag=valor inline
    if (API_VALUE_FLAGS.has(w)) { i++; continue; } // flag + valor no próximo token
    if (w.startsWith('-')) continue; // flag booleana (--paginate, --silent, -i, ...)
    return w;
  }
  return null;
}

/** Normaliza endpoint de `gh api` antes de testar contra GH_API_MUTATIONS —
 * remove esquema+host (URL absoluta), querystring e barra(s) final(is). */
function normalizeApiEndpoint(raw) {
  return String(raw ?? '')
    .replace(/^https?:\/\/[^/]+/i, '')
    .split('?')[0]
    .replace(/\/+$/, '');
}

/** Remove caracteres de aspas SEM apagar conteúdo (diferente de maskQuotes) —
 * usado só pra extrair valores de flags de `gh api` (endpoint, método), onde
 * preservar o valor real (ex.: endpoint citado por conter `?`) importa mais
 * que robustez total de parser de shell (não lida com espaço DENTRO de um
 * valor citado — não é o caso de endpoint/método, sempre 1 token). */
function dequote(s) {
  return String(s ?? '').replace(/['"]/g, '');
}

const GRAPHQL_MUTATION_RULES = [
  { re: /\bcreatePullRequest\b/i, use: 'ghPrCreate' },
  { re: /\bmergePullRequest\b/i, use: 'ghPrMerge' },
  { re: /\bcreateIssue\b/i, use: 'ghIssueCreate' },
];

/**
 * `gh api` que atinge um endpoint REST equivalente a um verbo já travado
 * (criar PR, mergear PR, criar issue) — mesma trava, caminho diferente.
 * Usa `seg.raw` (texto ORIGINAL do segmento, não mascarado) pra extrair
 * endpoint/método — `seg.words` já veio de maskQuotes e apagaria o valor de
 * qualquer argumento citado (ex.: endpoint entre aspas por conter `?`).
 * @param {{cmd:string, sub:string|null, words:string[], raw:string}} seg
 * @returns {{use:string}|null}
 */
export function apiEquivalent(seg) {
  if (!seg || seg.cmd !== 'gh' || seg.sub !== 'api') return null;
  const rawWords = dequote(seg.raw ?? '').split(/\s+/).filter(Boolean);
  const endpoint = apiEndpoint(rawWords);
  if (!endpoint) return null;
  const normalized = normalizeApiEndpoint(endpoint);
  if (normalized === 'graphql') {
    // gh api graphql sempre manda POST por baixo (não há GET em graphql) — o
    // método não é sinal confiável aqui.
    // 1) Valor de campo lido de ARQUIVO EXTERNO (`-f query=@arquivo` — forma
    //    idiomática do gh api pra queries não-triviais, não é ofuscação) —
    //    o hook não pode inspecionar o conteúdo do arquivo; fail-closed
    //    (bloqueia por padrão) é a postura consistente com o resto do
    //    arquivo em casos ambíguos (heredoc sem fechamento, aspa sem par).
    if (rawWords.some((w) => /=@/.test(w))) return { use: RULES_USE.ghPrCreate };
    // 2) Nome de mutation conhecido INLINE no texto do comando (não
    //    mascarado — o valor de -f query=... normalmente vem entre aspas,
    //    que maskQuotes já apaga de `words`; por isso usamos seg.raw). Não
    //    detecta mutation ofuscada/aliased — mesma filosofia de subconjunto
    //    deliberado do resto do arquivo.
    for (const rule of GRAPHQL_MUTATION_RULES) {
      if (rule.re.test(seg.raw ?? '')) return { use: RULES_USE[rule.use] };
    }
    return null;
  }
  const method = apiHttpMethod(rawWords);
  for (const rule of GH_API_MUTATIONS) {
    if (rule.methods.has(method) && rule.path.test(normalized)) return { use: RULES_USE[rule.use] };
  }
  return null;
}

/**
 * Decisão pura (exportada para teste): devolve {use} do 1º verbo de publicação
 * cru encontrado num segmento REAL (fora de aspas), ou null se permite. Comandos
 * que já invocam o prismanage são sempre permitidos (ele é dono desses verbos).
 *
 * `gh` words incluem o próprio comando (words[0]==='gh'); `words[2]` é o
 * sub-subcomando (create/merge). Para `git worktree`, o `add` é o token após o
 * sub (nextWordAfterSub) — pode haver flags globais (-C) antes de `worktree`.
 * @param {string} cmd
 * @returns {{ use: string } | null} null = permite
 */
export function decide(cmd) {
  if (invokesPrismanage(cmd)) return null;
  for (const seg of parseCommand(cmd)) {
    if (seg.cmd === 'gh' && seg.sub === 'pr' && seg.words[2] === 'create') return { use: RULES_USE.ghPrCreate };
    if (seg.cmd === 'gh' && seg.sub === 'pr' && seg.words[2] === 'merge') return { use: RULES_USE.ghPrMerge };
    if (seg.cmd === 'gh' && seg.sub === 'issue' && seg.words[2] === 'create') return { use: RULES_USE.ghIssueCreate };
    if (seg.cmd === 'git' && seg.sub === 'push') return { use: RULES_USE.gitPush };
    if (seg.cmd === 'git' && seg.sub === 'worktree' && nextWordAfterSub(seg) === 'add') return { use: RULES_USE.worktreeAdd };
    const apiHit = apiEquivalent(seg);
    if (apiHit) return apiHit;
  }
  return null;
}

// ── Log determinístico de git/gh cru (#189) ──────────────────────────────────

/** Nome do log, relativo à raiz `.prismanage/` da worktree principal. */
export const CRU_LOG_REL = ['.prismanage', 'git-gh-cru.log'];

/**
 * @typedef {Object} CruLogFields
 * @property {string} ts       — timestamp ISO (new Date().toISOString()).
 * @property {boolean} blocked — true se o hook negou (decide devolveu hit).
 * @property {string} cmd      — comando cru observado (tool_input.command).
 */

/**
 * Linha estruturada do log — função PURA e TOTAL (nunca lança; coage entradas).
 * Formato: `<ts> | <blocked|allowed> | <comando cru numa linha>\n`. O comando é
 * achatado (newlines → espaço) para garantir 1 comando = 1 linha, contrato que
 * o consumidor (`.prismanage/falhas.md`, "cada linha = 1 hole") depende.
 * @param {CruLogFields} fields
 * @returns {string}
 */
export function formatCruLogLine({ ts, blocked, cmd }) {
  const oneLine = String(cmd ?? '').replace(/\s*\r?\n\s*/g, ' ').trim();
  const status = blocked ? 'blocked' : 'allowed';
  return `${String(ts ?? '')} | ${status} | ${oneLine}\n`;
}

/**
 * Caminho do log ancorado numa raiz de worktree. Puro (só compõe o path).
 * @param {string} mainPath — raiz da worktree principal.
 * @returns {string}
 */
export function cruLogPathFrom(mainPath) {
  return path.join(mainPath, ...CRU_LOG_REL);
}

/**
 * Raiz da worktree PRINCIPAL via `git worktree list --porcelain` (1ª entrada —
 * mesmo padrão do mailbox agent-comms, ver session-guard.mjs mainWorktreePath /
 * decisão D-02). O hook é isolado (não importa de src/), então reimplementa o
 * spawn minimal. Fora de repo git / erro → null.
 * @returns {string|null}
 */
export function mainWorktreePath() {
  try {
    const r = spawnSync('git worktree list --porcelain', { shell: true, encoding: 'utf8', timeout: 5000 });
    if (r.status !== 0 || !r.stdout) return null;
    const m = r.stdout.match(/^worktree\s+(.+)$/m);
    return m ? m[1].trim() : null;
  } catch {
    return null;
  }
}

/**
 * Append BEST-EFFORT de uma linha num arquivo de log. Cria o diretório se faltar
 * e appenda atômico (`appendFileSync` = O_APPEND). QUALQUER erro (fs, path) é
 * ENGOLIDO aqui — nunca propaga para o caller, para não cair no catch de
 * fail-open do main() e virar um deny→allow acidental.
 * @param {string} filePath
 * @param {string} line
 * @returns {boolean} true se escreveu; false se algum erro foi engolido.
 */
export function appendCruLog(filePath, line) {
  try {
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    fs.appendFileSync(filePath, line);
    return true;
  } catch {
    return false;
  }
}

/**
 * Orquestra o log de UMA observação: se o comando é git/gh cru, resolve o path
 * ancorado na worktree principal e appenda a linha. TOTALMENTE isolado da
 * decisão — não devolve nada e não lança (best-effort duplo: try aqui +
 * appendCruLog engole). Comandos que não são git/gh cru (prismanage, echo,
 * literais) não geram linha alguma.
 * @param {string} cmd
 * @param {boolean} blocked
 */
export function logCruObservation(cmd, blocked) {
  try {
    if (!observesRawGitGh(cmd)) return;
    const mainPath = mainWorktreePath();
    if (!mainPath) return;
    const line = formatCruLogLine({ ts: new Date().toISOString(), blocked, cmd });
    appendCruLog(cruLogPathFrom(mainPath), line);
  } catch {
    // best-effort: o log NUNCA pode quebrar nem alterar a decisão do hook.
  }
}

/** Protocolo do hook: lê o payload no stdin, decide, emite deny se bloquear. */
function main() {
  try {
    const raw = fs.readFileSync(0, 'utf8');
    const input = raw ? JSON.parse(raw) : {};
    if (input.tool_name !== 'Bash') process.exit(0);

    const cmd = String(input.tool_input?.command || '');
    const hit = decide(cmd);

    // Log determinístico (#189): registra git/gh cru observado ANTES de decidir.
    // Isolado (try/catch próprio + append best-effort) → nunca vira o deny/allow.
    logCruObservation(cmd, !!hit);

    if (!hit) process.exit(0);

    const reason =
      'Fluxo travado no prismanage: comando cru de publicacao detectado. ' +
      'Use: ' + hit.use + '. ' +
      '(Mantem board + review assinado + diario sincronizados. Se precisar mesmo ' +
      'do comando cru, edite .claude/hooks/pretool-prismanage-lock.mjs.)';

    process.stdout.write(
      JSON.stringify({
        hookSpecificOutput: {
          hookEventName: 'PreToolUse',
          permissionDecision: 'deny',
          permissionDecisionReason: reason,
        },
      })
    );
    process.exit(0);
  } catch {
    // fail-open: bug na trava nunca bloqueia trabalho legitimo.
    process.exit(0);
  }
}

// Só roda o protocolo quando invocado como script (não no import do teste).
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main();
}
