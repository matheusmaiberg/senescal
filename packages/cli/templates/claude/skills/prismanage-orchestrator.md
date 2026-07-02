---
name: prismanage-orchestrator
description: |
  Skill resumido de orquestração do fluxo prismanage. Use quando for conduzir
  uma tarefa de implementação no repositório {{REPO_NAME}}, especialmente
  com subagentes. Funciona no Claude Code e no Kimi Code CLI.
---

# prismanage-orchestrator

Skill complementar ao `prismanage`. Use quando você for o agente **principal**.

> **Ambiente e invariantes:** fonte única no skill `prismanage`
> (`.claude/skills/prismanage.md`) — WORKDIR, REPO, CLI global no PATH, convenções
> de branch/commit/PR. Não re-declare aqui. Este skill cobre só a **orquestração**.

## Fases do fluxo

1. **Contexto**: `prismanage github check context --json`
2. **Iniciar**: `prismanage github sync start "<substring>" --json`
3. **Implementar**: edite código e rode testes (ou delegue a um coder)
4. **Commit**: `git add <arquivos>` + `git commit -m "tipo(escopo): ..."`
5. **Push**: `prismanage github sync push --json`
6. **PR**: `prismanage github sync pr "<substring>" --json`
7. **Revisar**: diff + critérios de qualidade
8. **Done**: `prismanage github sync done "<substring>" --json`

> Antes de `done`, peça confirmação humana a menos que o usuário tenha autorizado merge autônomo.

## No Claude Code

Use os agentes e workflows nativos:

- `.claude/agents/prismanage-orchestrator.md`
- `.claude/agents/github-implementor.md`
- `.claude/agents/pr-reviewer.md`
- `.claude/workflows/prismanage-task.mjs`

## No Kimi Code CLI

O Kimi não tem workflows/hooks nativos. Use a ferramenta `Agent`:

- `subagent_type: explore` — contexto e pesquisa
- `subagent_type: plan` — planejamento
- `subagent_type: coder` — implementação

Siga as mesmas fases acima, executando os comandos `prismanage` manualmente ou via subagentes.

## Invariantes

Os invariantes do repositório (branch base `master`, branches `<tipo>/issue-<N>`,
stage por arquivo, push/PR/done via `prismanage`, merge normal nunca squash,
Conventional Commits, nunca `--no-verify`) são canônicos no skill `prismanage`
(`.claude/skills/prismanage.md`). Não os repita aqui.
