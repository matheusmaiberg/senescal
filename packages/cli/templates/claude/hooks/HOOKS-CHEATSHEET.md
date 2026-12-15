# Hooks do Senescal — Cheatsheet para Agentes

## Regra de ouro

Comandos `senescal` **SÃO SEMPRE PERMITIDOS**, exceto:

- `senescal github sync done` — exige persona `orquestrador`
- `senescal agent sync finish` — exige persona `orquestrador`
- `senescal agent sync merge` — exige persona `orquestrador`
- `senescal github sync start <N>` — bloqueado se issue #N CLOSED (pelo hook `issue-state-check`)
- `senescal github sync state <N>` — bloqueado se issue #N CLOSED (pelo hook `issue-state-check`)

**99% dos comandos `senescal` passam livremente** — use-os!

## Comandos git/gh CRUS bloqueados

| Comando cru | Use em vez disso |
|---|---|
| `git push` | `senescal github sync push` |
| `gh pr create` | `senescal github sync pr "<substring>"` |
| `gh pr merge` | `senescal github sync done "<substring>"` |
| `gh issue create` | `senescal github make issue --title "..."` |
| `git worktree add` | `senescal agent sync start <issue>` |
| `git stash/pull/merge/rebase/checkout/switch` em árvore suja | commite antes OU use worktree isolada |
| `git commit` em master (dir principal) | use worktree isolada |
| `npm install` / `yarn` / `bun` | `pnpm install` |

## Comandos git/gh PERMITIDOS

- `git add <arquivo>` — sempre por arquivo específico, **NUNCA** `git add -A`
- `git commit` em worktree isolada
- `git status`, `git log`, `git diff`, `git show` — read-only
- `git checkout -b <branch>` em worktree isolada
- `gh issue view`, `gh pr view` — read-only
- `senescal ...` — **SEMPRE PERMITIDO** (exceto os sensíveis acima: os 3 do `persona-guard` + os 2 do `issue-state-check`)

## Se você é um agente

1. **Registre-se no início**: `senescal agent check persona <role>`
   - Roles disponíveis (8): `orquestrador`, `spec-planner`, `test-author`, `implementor`, `pr-reviewer`, `quality-gate`, `analista`, `humano` — ou consulte `senescal agent check persona <role>`
2. **Use `senescal` para tudo** (nunca git/gh cru de publicação)
3. **Se blocked**: leia a mensagem de deny inteira — ela diz o comando correto
4. **Na dúvida**: `senescal list` mostra todos os comandos disponíveis

## Mensagens de deny — como interpretar

Cada mensagem de deny tem:

- **⛔ O que foi bloqueado e por quê**
- **✅ O comando correto a usar**
- **📋 Como se portar no futuro**

**Leia a mensagem inteira** — ela te ensina a não errar de novo.

## Mapeamento de hooks

| Hook | O que bloqueia | `senescal` é afetado? |
|---|---|---|
| `senescal-lock` | git/gh cru de publicação (push, pr create, pr merge, issue create, worktree add) | **NÃO** — `senescal` passa livremente |
| `persona-guard` | 3 comandos sensíveis (sync done, agent sync finish/merge) sem persona orquestrador | **SIM** — só esses 3 |
| `issue-state-check` | `sync start <N>` e `sync state <N>` se issue CLOSED | **SIM** — só esses 2 |
| `dirty-tree` | git cru de sync/reescrita em árvore suja | **NÃO** — `senescal` passa livremente |
| `protected-branch` | git commit/checkout -b/switch -c em master (dir principal) | **NÃO** — `senescal` passa livremente |
| `package-manager` | npm/yarn/bun | **NÃO** — `senescal` passa livremente |
| `master-write-guard` (priority 85) | Write/Edit/MultiEdit/NotebookEdit no dir principal — **BLOQUEIA** a escrita de arquivo no dir principal (use worktree isolada), exceto `.senescal/**` (permitido) | **NÃO** — comandos `senescal` passam; a escrita de arquivo é negada |

## Exemplos práticos

### ❌ ERRADO (bloqueado)

```bash
git push origin master           # → use: senescal github sync push
gh pr create --title "..."       # → use: senescal github sync pr "substring"
gh pr merge 42                   # → use: senescal github sync done "substring"
gh issue create --title "..."    # → use: senescal github make issue --title "..."
git worktree add ../wt origin/master  # → use: senescal agent sync start <issue>
npm install                      # → use: pnpm install
git commit -m "..."              # (no dir principal) → use worktree isolada
```

### ✅ CERTO (permitido)

```bash
senescal github sync push      # permitido
senescal github sync pr "fix"  # permitido
senescal github check context  # permitido
senescal list github           # permitido
senescal agent check persona orquestrador  # permitido
git status                       # permitido (read-only)
git log --oneline -10            # permitido (read-only)
git add packages/cli/src/foo.mjs # permitido (arquivo específico)
git commit -m "feat: ..."        # permitido EM WORKTREE ISOLADA
```

## Resumo rápido

- **`senescal` é seu amigo** — use-o para tudo
- **git/gh cru de publicação** → bloqueado (use `senescal`)
- **git read-only** → permitido
- **Se blocked** → leia a mensagem de deny, ela te ensina
- **Na dúvida** → `senescal list`
