# Artefatos recuperados — 2026-08-01

Preservação de playbooks e reviews de worktrees que foram criadas **aninhadas**
(bug no `provision.mjs:147-148` — usa `paths.root` em vez de `mainWorktreePath`,
criando worktrees em `worktrees/ide/worktrees/<nome>` em vez de `worktrees/<nome>`).

## Contexto

O bug foi descoberto ao investigar "attach worktrees no VS Code não funciona".
Antes da limpeza, 4 artefatos estavam em worktrees aninhadas/dangling:

| Artefato | Origem | Conteúdo |
|---|---|---|
| `f1-playbook.md` | `worktrees/workflows-agent-detachment/` (dangling) | Playbook da F1 (#351) — 173 linhas |
| `f0-doc-playbook.md` | `worktrees/workflows-agent-detachment/` (dangling) | Playbook da F0-doc (#350) — 88 linhas |
| `review-c2.md` | `worktrees/ide/worktrees/workflows-agent-detachment/docs/` | Review ciclo 2 do PR #361 (9 bloqueios B1-B9) |
| `f0-playbook.md` | `worktrees/ide/worktrees/workflows-v2-f0/` | Playbook da F0 (#349, já mergeada) — 215 linhas |

## Ação tomada

1. Backup dos 4 arquivos aqui (dentro da worktree IDE, contexto natural)
2. `sync finish workflows-agent-detachment --force` (branch `agent/workflows-agent-detachment` já mergeada)
3. `git worktree remove --force` das worktrees aninhadas
4. Limpeza do registry (removidos `debug-nested` e `i350-f0-doc`)
5. Deleção das branches obsoletas

## Valor preservado

- **`review-c2.md`**: lista 9 bloqueios B1-B9 identificados pelo pr-reviewer (Ravi Salles). **B1 é crítico**: `branch-reviewer.md` foi classificado erroneamente como "sem correspondente" — é na verdade o prompt de Review do `implement-milestone-issues.mjs:331-343`. A F1 precisa corrigir isso.
- **`f1-playbook.md`**: playbook da issue #351 (F1), que está em andamento em `worktrees/i351-f1-migrar-workflows-lib` com outro agente.

## Fix pendente

O bug do `provision.mjs` ainda não foi corrigido. Próxima issue:
- Trocar `paths.root` por `mainWorktreePath(ctx)` em `provision.mjs:147-148,192,212,231`
- Adicionar assert com warn quando CWD é worktree vinculada
- Teste de regressão no molde RAD-002
