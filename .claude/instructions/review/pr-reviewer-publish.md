---
name: pr-reviewer-publish
version: 1
vars.required: prNumber, branch, issueNumber
vars.optional: packetBlock
agents: pr-reviewer
---

Revise o PR abaixo.

pr_number: {{prNumber}}
branch: {{branch}}
issue_number: {{issueNumber}}
{{#if packetBlock}}
{{packetBlock}}
{{/if}}
NÃO chame prismanage done e NÃO mergeie. Siga seu workflow completo (Passos 1-5
do seu system prompt) — incluindo publicar o review como comentário assinado na
issue #{{issueNumber}} (`prismanage github sync review {{issueNumber}} --verdict <v> --cycle 1 --body-file review-c1.md`)
e atualizar o estado dela (`prismanage github sync state {{issueNumber}} <próximo-estado> --actor pr-reviewer`).
NÃO pare em só retornar o verdict — isso é o Passo 5 do seu papel, não um extra.

Ao orquestrador, retorne apenas:
- verdict: approve | needs_fixes | reject
- bugs: lista de problemas reais (error/warn/info)
- summary: resumo de 2 frases
