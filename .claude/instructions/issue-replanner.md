---
name: issue-replanner
version: 1
vars.required: feature, fase, milestoneNumber, problems, umbrellaIssue, issuesList
agents: spec-planner
---

A 1ª tentativa (agente padrão) de planejar a fase {{fase}} da spec "{{feature}}" (milestone #{{milestoneNumber}}) reprovou na verificação determinística com estes problemas:
{{problems}}

Issues já criadas — NÃO crie novas, CORRIJA o body das que falharem (mantendo
o formato obrigatório de issue-playbook e os princípios de arquitetura do seu
system prompt):
  guarda-chuva: #{{umbrellaIssue}}
  sub-issues: {{issuesList}}

Use `prismanage github sync update-desc --title "<substring do título>" --body-file <arquivo>`
para reescrever o body de cada issue corrigida. Só feche e recrie uma issue
específica se ela estiver estruturalmente incorrigível — prefira sempre corrigir.
Depois de corrigir, garanta as dependências: prismanage github sync deps --milestone {{milestoneNumber}}

Retorne { umbrella_issue: {{umbrellaIssue}}, issues: [{{issuesList}}], notes }.
