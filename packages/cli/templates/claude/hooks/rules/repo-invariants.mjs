/**
 * rules/repo-invariants.mjs — Invariantes do repo viram bloqueio automático.
 *
 * BLOQUEIA (PreToolUse, Bash):
 *   1. `git add` amplo — `-A` (inclusive em cluster, ex.: `-pA`), `.` como
 *      pathspec ou `--all`: engole trabalho alheio p/ dentro do PR.
 *   2. `git commit --no-verify`/`-n` (cluster incluso): bypassa os hooks
 *      de pre-commit em vez de investigar a causa raiz.
 *   3. `git push --force`/`-f`/`--force-with-lease` quando a branch atual
 *      (session-state) é master/main: reescreve histórico público.
 *
 * Defesa em profundidade: o senescal-lock (100) já barra todo `git push`
 * cru; o ramo 3 só morde quando o lock está desabilitado por config.
 * Fail-open: sem branch determinável, o force-push é permitido (ramo 3
 * nunca bloqueia no escuro).
 *
 * ═══════════════════════════════════════════════════════════════════════════
 * PARA AGENTES — COMO SE PORTAR:
 * ═══════════════════════════════════════════════════════════════════════════
 *
 * ✅ `git add <arquivo1> <arquivo2>` (por arquivo, sempre), `git commit`
 *    normal e `git push --force` fora de master/main passam livres.
 * ❌ Bloqueados apenas: add amplo, --no-verify e force-push em master/main.
 * 💡 Se recebeu deny: corrija pelo comando indicado na mensagem — adicione
 *    arquivos nomeados, investigue o hook que falhou ou use push normal.
 * Ver cheatsheet completo: .claude/hooks/HOOKS-CHEATSHEET.md
 * ═══════════════════════════════════════════════════════════════════════════
 */

import { parseCommand, shortFlagChars } from '../conditions/command-matches.mjs';
import { checkSessionFast, getBranch } from '../conditions/session-state.mjs';
import { deny } from '../actions/deny.mjs';

export const meta = {
  name: 'repo-invariants',
  events: ['PreToolUse'],
  priority: 85,
};

const PROTECTED_BRANCHES = new Set(['master', 'main']);

/** Mensagem de deny por invariante (prefixo do repo: `senescal: ...`). */
const MESSAGES = {
  gitAddBroad:
    "use 'git add <arquivo>' específico (invariante repo — evita engolir trabalho alheio)",
  noVerify:
    '--no-verify bypassa hooks de pre-commit (invariante repo). ' +
    'Investigue a causa raiz do hook falhar; não bypass.',
  forcePushMaster:
    'force-push em master é invariante repo (histórico público). Use push normal ou rebase.',
};

/** Tokens após o subcomando do segmento (ex.: `add` em `git add .`). */
function argsAfterSub(seg) {
  const idx = seg.words.indexOf(seg.sub);
  return idx >= 0 ? seg.words.slice(idx + 1) : [];
}

/**
 * Tokens de flag do segmento: após o subcomando e antes de um eventual
 * `--` separador (depois dele tudo é pathspec/refspec, nunca flag).
 */
function flagWords(seg) {
  const args = argsAfterSub(seg);
  const sep = args.indexOf('--');
  return sep >= 0 ? args.slice(0, sep) : args;
}

/** `git add` amplo: `-A` (cluster incluso), `--all` ou `.` como pathspec. */
function isGitAddBroad(seg) {
  const flags = flagWords(seg);
  if (shortFlagChars(flags).has('A')) return true;
  if (flags.some((w) => w === '--all' || w.startsWith('--all='))) return true;
  return argsAfterSub(seg).includes('.');
}

/** `git commit` com `--no-verify` ou `-n` (cluster incluso). */
function isNoVerify(seg) {
  const flags = flagWords(seg);
  if (shortFlagChars(flags).has('n')) return true;
  return flags.some((w) => w === '--no-verify' || w.startsWith('--no-verify='));
}

/** `git push` com `--force`, `-f` (cluster incluso) ou `--force-with-lease*`. */
function isForcePush(seg) {
  const flags = flagWords(seg);
  if (shortFlagChars(flags).has('f')) return true;
  return flags.some(
    (w) => w === '--force' || w.startsWith('--force-with-lease'),
  );
}

/**
 * Classificação pura (#404): qual invariante o comando viola?
 *
 * Precedência determinística: o PRIMEIRO segmento violado vence (os três
 * invariantes ocupam subcomandos disjuntos — add/commit/push —, então só
 * comandos compostos definem a ordem). Force-push só classifica com a
 * branch em master/main; sem branch (null/'') ou em feature → null
 * (fail-open, conservador).
 *
 * @param {string} cmd
 * @param {string|null} [branch] — branch atual, quando determinável
 * @returns {'gitAddBroad'|'noVerify'|'forcePushMaster'|null}
 */
export function classifyRepoInvariant(cmd, branch) {
  const onProtected = typeof branch === 'string' && PROTECTED_BRANCHES.has(branch);
  for (const seg of parseCommand(cmd)) {
    if (seg.cmd !== 'git' || !seg.sub) continue;
    if (seg.sub === 'add' && isGitAddBroad(seg)) return 'gitAddBroad';
    if (seg.sub === 'commit' && isNoVerify(seg)) return 'noVerify';
    if (seg.sub === 'push' && onProtected && isForcePush(seg)) {
      return 'forcePushMaster';
    }
  }
  return null;
}

/** O comando é `git push` com force em algum segmento? (branch não decidida) */
function hasForcePush(cmd) {
  return parseCommand(cmd).some(
    (seg) => seg.cmd === 'git' && seg.sub === 'push' && isForcePush(seg),
  );
}

export function matches(input) {
  if (input?.tool_name !== 'Bash') return false;
  const cmd = String(input.tool_input?.command || '');
  // add/noVerify decidem-se do comando; force-push entra como match
  // POTENCIAL (sem branch) para o execute resolver a branch e decidir —
  // sem isto a rule nunca rodaria no ramo 3.
  return classifyRepoInvariant(cmd, null) !== null || hasForcePush(cmd);
}

export function execute(input, { cwd, rule } = {}) {
  const cmd = String(input?.tool_input?.command || '');

  let kind = classifyRepoInvariant(cmd, null);
  if (!kind && hasForcePush(cmd)) {
    // Lazy: a sessão só é consultada p/ push force — add/commit jamais
    // spawnam o CLI. Fail-open: sessão nula/branch vazia → classify null.
    const branch = getBranch(checkSessionFast(cwd));
    kind = classifyRepoInvariant(cmd, branch);
  }
  if (!kind) return null;

  const message = rule?.message || `senescal: ${MESSAGES[kind]}`;
  return deny(message);
}
