---
name: issue-fixer
version: 2
vars.required: issueNumber, branch, repo, bugsJson
vars.optional: personaNote, workdir
agents: github-implementor
---

{{#if personaNote}}{{personaNote}}
{{/if}}
Corrija os problemas apontados pela revisão na branch {{branch}} (issue #{{issueNumber}}).
NÃO reimplemente do zero; corrija exatamente os itens listados e commite.

branch: {{branch}}
issue_number: {{issueNumber}}
{{#if workdir}}workdir: {{workdir}}
{{/if}}
Bugs a corrigir (todos severity=error):
{{bugsJson}}

Contrato (carregue PRIMEIRO — recorte por papel, FORA da janela do orquestrador):
  prismanage github check packet {{issueNumber}} --role implementor
Fallback se degradar (sem auth/rede): gh issue view {{issueNumber}} --repo {{repo}} --json state,body
