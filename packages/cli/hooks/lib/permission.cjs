/**
 * Lógica de permissão de push (pre-push hook) — pure functions, sem IO.
 *
 * Separada de pre-push.cjs para ser testável isoladamente (sem git/gh/spawn).
 * O hook reúne as entradas (remoteExists, openPRs, hasOpenIssue) e delega
 * a decisão a decidePushPermission().
 *
 * Políticas (em ordem de precedência):
 *   1. Deleção (push --delete)                      → allow
 *   2. Branch protegida (master/main/deploy)        → block
 *   3. Primeiro push (branch inexistente no remote):
 *      a. issue-<N> com issue aberta                → allow (chicken-and-egg)
 *      b. caso contrário                            → allow c/ aviso (orphan uma vez)
 *   4. Branch já existente no remote:
 *      a. PR aberto                                 → allow
 *      b. sem PR + issue-<N> aberta                 → allow (sync pr em curso — fix #146)
 *      c. sem PR + sem issue aberta                 → block (orphan/stale)
 *      d. falha ao consultar PRs                    → block (segurança)
 *
 * A exceção (b) do item 4 é o fix do bug #146: o `sync pr` faz git push ANTES
 * de criar o PR; quando a branch já existe no remote (p.ex. após um `sync push`
 * ou uma execução parcial de `sync pr`), o push interno travava em BLOQUEIO 2.
 * Agora, se a branch casa issue-<N> e essa issue está OPEN, o push é permitido
 * (o PR nasce no passo seguinte). Proteção orphan permanece: branches sem
 * issue-<N> (ou com issue fechada) continuam bloqueadas até existir PR.
 */

const PROTECTED_BRANCHES = ["master", "main", "deploy"];

/**
 * Extrai o número da issue do nome da branch pelo padrão issue-<N>.
 * @param {string} branch
 * @returns {number|null}
 */
function issueNumberFromBranch(branch) {
  const m = String(branch ?? "").match(/issue-(\d+)/i);
  return m ? Number(m[1]) : null;
}

/**
 * Decide se o push deve ser permitido ou bloqueado. Pure — sem IO.
 *
 * @param {object} args
 * @param {string}  args.branch
 * @param {boolean} args.isDeletionOnly  — push --delete only?
 * @param {boolean} args.remoteExists     — branch já existe no origin?
 * @param {Array|null} args.openPRs       — PRs abertos para a branch
 *                                         (null = consulta ao gh falhou)
 * @param {boolean} args.hasOpenIssue     — branch casa issue-<N> e essa issue está OPEN?
 * @returns {{
 *   allow: boolean,
 *   reason: 'deletion'|'protected'|'first-push-issue'|'first-push-orphan'
 *          |'pr-open'|'issue-linked-no-pr'|'orphan-no-pr'|'gh-failed',
 *   message?: string,
 *   hint?: string[]
 * }}
 */
function decidePushPermission({ branch, isDeletionOnly, remoteExists, openPRs, hasOpenIssue }) {
  // 1. Deleções sempre permitidas
  if (isDeletionOnly) {
    return { allow: true, reason: "deletion" };
  }

  // 2. Branch protegida
  if (PROTECTED_BRANCHES.includes(branch)) {
    return {
      allow: false,
      reason: "protected",
      message: `PUSH BLOQUEADO — Push direto para '${branch}' e proibido.`,
      hint: [
        "",
        "Todo codigo deve chegar a master via Pull Request.",
        "",
        "Fluxo correto:",
        "  1. Trabalhe numa branch:  git checkout -b feat/minha-feature",
        '  2. Commit:                git commit -m "feat: descricao"',
        "  3. Push da branch:        git push -u origin feat/minha-feature",
        '  4. Abrir PR:              prismanage github sync pr "substring"',
        '  5. Merge apos review:     prismanage github sync done "substring"',
        "",
        "Para HOTFIX de producao (somente emergencias):",
        "   git push --no-verify  # pula hooks intencionalmente",
        "",
      ],
    };
  }

  // 3. Primeiro push (branch inexistente no remote)
  if (!remoteExists) {
    if (hasOpenIssue) {
      return {
        allow: true,
        reason: "first-push-issue",
        message: `Primeiro push da branch '${branch}' (issue detectada) — crie o PR em seguida:`,
        hint: ["   prismanage github sync pr"],
      };
    }
    return {
      allow: true,
      reason: "first-push-orphan",
      message: `Primeiro push da branch '${branch}' — crie o PR em seguida:`,
      hint: ['   prismanage github sync pr "<substring-titulo>"'],
    };
  }

  // 4. Branch já existente no remote

  // 4d. Falha ao consultar PRs → bloqueia por segurança
  if (openPRs === null) {
    return {
      allow: false,
      reason: "gh-failed",
      message: "Nao foi possivel verificar PRs abertos. Push bloqueado por seguranca.",
    };
  }

  // 4a. PR aberto → permite
  if (openPRs.length > 0) {
    return { allow: true, reason: "pr-open" };
  }

  // 4b. Sem PR + issue aberta vinculada → permite (sync pr em curso — fix #146).
  // Proteção orphan permanece no 4c.
  if (hasOpenIssue) {
    return {
      allow: true,
      reason: "issue-linked-no-pr",
      message: `Branch '${branch}' tem issue aberta vinculada e ainda sem PR — permitindo push (crie o PR em seguida):`,
      hint: ["   prismanage github sync pr"],
    };
  }

  // 4c. Sem PR + sem issue aberta → orphan/stale → bloqueia
  return {
    allow: false,
    reason: "orphan-no-pr",
    message: `PUSH BLOQUEADO — Nenhum PR aberto para branch '${branch}'.`,
    hint: [
      "",
      "Antes de dar push, crie o PR:",
      "   prismanage github sync pr",
      "",
      "Se o PR ja existe mas nao foi detectado:",
      `   gh pr list --head ${branch}`,
      "",
      "Para pular esta verificacao (nao recomendado):",
      "   git push --no-verify",
      "",
    ],
  };
}

module.exports = {
  PROTECTED_BRANCHES,
  issueNumberFromBranch,
  decidePushPermission,
};
