# Hooks do Prismanage — Cheatsheet para Agentes

## Regra de ouro

Comandos `prismanage` **SÃO SEMPRE PERMITIDOS**, exceto:

- `prismanage github sync done` — exige persona `orquestrador`
- `prismanage agent sync finish` — exige persona `orquestrador`
- `prismanage agent sync merge` — exige persona `orquestrador`
- `prismanage github sync start <N>` — bloqueado se issue #N CLOSED (pelo hook `issue-state-check`)
- `prismanage github sync state <N>` — bloqueado se issue #N CLOSED (pelo hook `issue-state-check`)

**99% dos comandos `prismanage` passam livremente** — use-os!

## Comandos git/gh CRUS bloqueados

| Comando cru | Use em vez disso |
|---|---|
| `git push` | `prismanage github sync push` |
| `gh pr create` | `prismanage github sync pr "<substring>"` |
| `gh pr merge` | `prismanage github sync done "<substring>"` |
| `gh issue create` | `prismanage github make issue --title "..."` |
| `git worktree add` | `prismanage agent sync start <issue>` |
| `git stash/pull/merge/rebase/checkout/switch` em árvore suja | commite antes OU use worktree isolada |
| `git commit` em master (dir principal) | use worktree isolada |
| `npm install` / `yarn` / `bun` | `pnpm install` |

## Comandos git/gh PERMITIDOS

- `git add <arquivo>` — sempre por arquivo específico, **NUNCA** `git add -A`
- `git commit` em worktree isolada
- `git status`, `git log`, `git diff`, `git show` — read-only
- `git checkout -b <branch>` em worktree isolada
- `gh issue view`, `gh pr view` — read-only
- `prismanage ...` — **SEMPRE PERMITIDO** (exceto os 3 sensíveis acima)

## Se você é um agente

1. **Registre-se no início**: `prismanage agent check persona <role>`
   - Roles disponíveis: `orquestrador`, `implementor`, `pr-reviewer`, `spec-planner`
2. **Use `prismanage` para tudo** (nunca git/gh cru de publicação)
3. **Se blocked**: leia a mensagem de deny inteira — ela diz o comando correto
4. **Na dúvida**: `prismanage list` mostra todos os comandos disponíveis

## Mensagens de deny — como interpretar

Cada mensagem de deny tem:

- **⛔ O que foi bloqueado e por quê**
- **✅ O comando correto a usar**
- **📋 Como se portar no futuro**

**Leia a mensagem inteira** — ela te ensina a não errar de novo.

## Mapeamento de hooks

| Hook | O que bloqueia | `prismanage` é afetado? |
|---|---|---|
| `prismanage-lock` | git/gh cru de publicação (push, pr create, pr merge, issue create, worktree add) | **NÃO** — `prismanage` passa livremente |
| `persona-guard` | 3 comandos sensíveis (sync done, agent sync finish/merge) sem persona orquestrador | **SIM** — só esses 3 |
| `issue-state-check` | `sync start <N>` e `sync state <N>` se issue CLOSED | **SIM** — só esses 2 |
| `dirty-tree` | git cru de sync/reescrita em árvore suja | **NÃO** — `prismanage` passa livremente |
| `protected-branch` | git commit/checkout -b/switch -c em master (dir principal) | **NÃO** — `prismanage` passa livremente |
| `package-manager` | npm/yarn/bun | **NÃO** — `prismanage` passa livremente |

## Exemplos práticos

### ❌ ERRADO (bloqueado)

```bash
git push origin master           # → use: prismanage github sync push
gh pr create --title "..."       # → use: prismanage github sync pr "substring"
gh pr merge 42                   # → use: prismanage github sync done "substring"
gh issue create --title "..."    # → use: prismanage github make issue --title "..."
git worktree add ../wt origin/master  # → use: prismanage agent sync start <issue>
npm install                      # → use: pnpm install
git commit -m "..."              # (no dir principal) → use worktree isolada
```

### ✅ CERTO (permitido)

```bash
prismanage github sync push      # permitido
prismanage github sync pr "fix"  # permitido
prismanage github check context  # permitido
prismanage list github           # permitido
prismanage agent check persona orquestrador  # permitido
git status                       # permitido (read-only)
git log --oneline -10            # permitido (read-only)
git add packages/cli/src/foo.mjs # permitido (arquivo específico)
git commit -m "feat: ..."        # permitido EM WORKTREE ISOLADA
```

## Resumo rápido

- **`prismanage` é seu amigo** — use-o para tudo
- **git/gh cru de publicação** → bloqueado (use `prismanage`)
- **git read-only** → permitido
- **Se blocked** → leia a mensagem de deny, ela te ensina
- **Na dúvida** → `prismanage list`
