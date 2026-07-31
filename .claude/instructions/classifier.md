---
name: classifier
version: 2
vars.required: rolesList, issueTitle
vars.optional: context, issueNumber, repo
---

Classifique a issue abaixo em UM destes papéis: {{rolesList}}.

Título: {{issueTitle}}
{{#if context}}Contexto: {{context}}
{{/if}}{{#if issueNumber}}Busque o corpo SÓ desta issue (não a lista inteira do milestone) antes de decidir:
  gh issue view {{issueNumber}} --repo {{repo}} --json body --jq .body

{{/if}}Responda só com o "role" mais adequado ao TIPO de trabalho que a issue pede.
