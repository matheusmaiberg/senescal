---
name: branch-reviewer
version: 1
vars.required: branch, issueNumber, workdir, repo
vars.optional: packetBlock
agents: pr-reviewer
---

Revise o diff da branch abaixo contra a issue-playbook. Bloqueie bugs E violações
de arquitetura (DRY, ports & adapters, factory/registry, ISP, camadas).

pr_number: (ainda sem PR — revise a branch)
branch: {{branch}}
issue_number: {{issueNumber}}
workdir: {{workdir}}
{{#if packetBlock}}
{{packetBlock}}
{{/if}}
