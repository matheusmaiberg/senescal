---
name: issue-implementor
version: 1
vars.required: task, issueNumber, branch
vars.optional: context, personaPreamble
agents: github-implementor
---

{{#if personaPreamble}}{{personaPreamble}}
{{/if}}
Missão: {{task}}
{{#if context}}Contexto: {{context}}
{{/if}}
Issue: #{{issueNumber}}
Branch já criada: {{branch}}

CONTEXTO DA ISSUE (carregue PRIMEIRO — complementa a missão acima, montado
FORA da janela do orquestrador):
  prismanage github check packet {{issueNumber}} --role implementor
Esse recorte por papel = body-playbook + spec + reviews + journal (útil mesmo
quando a issue nasceu de um draft agora mesmo — a Missão/Contexto acima cobre
o que o orquestrador sabe, o packet cobre o que já está registrado na issue).
Fallback se o comando degradar (sem auth/rede, seções marcadas [missing]):
  gh issue view {{issueNumber}} --json state,body

Siga seu checklist com estas regras adicionais:
1. PREFLIGHT de isolamento (antes de QUALQUER git): rode `prismanage agent guard here`.
   Se ele acusar risco de colisão (você está no working dir PRINCIPAL compartilhado),
   PARE — retorne ok=false com um summary explicando que há risco de colisão
   multi-sessão e que esta issue precisa rodar isolada (uma sessão por working dir).
   NÃO force checkout nem commit: dois HEADs no mesmo dir embaralham os commits
   (foi o que aconteceu no #47). Deixe o orquestrador serializar/isolar.
2. Faça checkout da branch {{branch}} (não recrie; ela já existe).
3. Implemente a mudança mínima necessária.
4. Valide (tsc, testes, prismanage check pr-issues).
5. Commite com arquivos específicos.
6. NÃO faça push nem abra PR — o orquestrador fará isso.
7. Retorne ok=true com branch, commits, files_changed e, se possível, um resumo.

NUNCA use git push, gh pr create ou prismanage done.
