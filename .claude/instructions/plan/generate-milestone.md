---
name: generate-milestone
version: 1
vars.required: feature, fase
---

Você é um executor de comandos — NÃO decida nada. Execute e retorne.

1. senescal github make milestone-from-spec {{feature}} --fase {{fase}} --create --json
   (se o milestone da fase JÁ existir com o título "{{feature}}/f{{fase}} — …", use
    --update <numero> em vez de --create; descubra com: senescal github check milestones)
2. Retorne { milestone_number, title } de results[0].
