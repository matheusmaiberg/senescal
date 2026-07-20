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
