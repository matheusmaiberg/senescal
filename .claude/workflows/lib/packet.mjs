// Helper único p/ montar o bloco de auto-carga de contexto POR PAPEL (#199).
// Antes: 3 cópias inline (agent-task Execute, agent-task Review, review-open-prs).
// O subagente monta o contrato ele mesmo, FORA da janela do orquestrador — o
// body da issue NÃO trafega pela janela de quem delega.
//
// O bloco é injetado no prompt via var `packetBlock` das instructions
// (executor, code-reviewer-task, pr-reviewer, branch-reviewer). Sem `issueRef`,
// retorna string vazia (o `{{#if packetBlock}}` da instruction omite a seção).

/**
 * Monta o bloco markdown de contexto por papel.
 *
 * @param {string|number|null} issueRef - ref da issue (número ou owner/repo#N).
 *   Falsy → retorna '' (workflow sem issue vinculada, ex.: tarefa livre).
 * @param {string} role - papel do subagente (implementor | pr-reviewer | ...).
 * @param {object} [opts]
 * @param {string} [opts.repo] - repo p/ o fallback `gh issue view --repo`.
 *   Quando ausente, o fallback omite `--repo` (gh usa o repo do cwd).
 * @returns {string} bloco markdown (com trailing newline) ou ''.
 */
export function packetBlock(issueRef, role, { repo } = {}) {
  if (!issueRef) return ''
  const fallback = repo
    ? `gh issue view ${issueRef} --repo ${repo} --json state,body`
    : `gh issue view ${issueRef} --json state,body`
  return `## Seu contexto (carregue PRIMEIRO — é o contrato)

Antes de qualquer coisa, rode para carregar o recorte determinístico do seu papel:
\`\`\`
prismanage github check packet ${issueRef} --role ${role}
\`\`\`
Esse recorte (body-playbook + spec + reviews + journal) é o contrato — implemente à risca.
Fallback se o comando degradar (sem auth/rede, seções marcadas \`[missing]\`): \`${fallback}\`.

`
}
