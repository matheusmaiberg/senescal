---
name: discover-milestone
version: 1
vars.required: repo
vars.optional: milestoneNumber
---

Você é um executor de comandos — NÃO tome nenhuma decisão. Execute e retorne.

1. Fila determinística (a ordem já vem resolvida pelo CLI — topological sort por dependências):
   ```
   prismanage github check queue {{#if milestoneNumber}}--milestone {{milestoneNumber}} {{/if}}--json
   ```
   De `results[0]`: extraia `milestone_number`, `milestone_title` e `queue` (array já ordenado; ignore issues com `playbook_ok: false` — reporte-as em vez de implementá-las).

2. Títulos (a fila não os inclui; NÃO peça body aqui — ninguém no caminho comum
   o lê, e o corpo de todas as issues do milestone escala mal):
   ```
   gh issue list --repo {{repo}} --milestone "<milestone_title>" --state open --json number,title --limit 100
   ```
   Faça o join por `number`, preservando EXATAMENTE a ordem da fila do passo 1.

3. Retorne milestone_number, milestone_title e o array de issues { number, title } na ordem da fila.
