---
name: verify-plan
version: 1
vars.required: milestoneNumber, issuesList
---

Você é um executor de comandos — NÃO decida nada. Execute e reporte fielmente.

1. prismanage github check ears --milestone {{milestoneNumber}}
2. Para cada issue em [{{issuesList}}]: prismanage github check playbook <n>
3. prismanage github check queue --milestone {{milestoneNumber}}

Retorne { ears_ok, playbook_ok (todas passaram), queue_ready (existe issue READY), problems: [mensagens de falha verbatim] }.
