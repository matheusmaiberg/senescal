---
name: prismanage-guard
description: Guarda anti-colisao multi-sessao para Claude e Kimi — verifica se o working dir atual e seguro antes de comandos de sync/reescrita no repo prismanage.ai.
---

## Quando usar

Antes de executar qualquer comando git de **sync ou reescrita** no working dir atual:

- `git checkout`, `git switch`
- `git pull`, `git merge`, `git rebase`
- `git stash`, `git stash pop`
- `git reset --hard`
- `prismanage github sync push/pr/done`
- `prismanage agent sync start/finish/merge/remove`

## Comando

```bash
prismanage agent guard here
```

Use `--fast` para pular o fetch (mais rapido, sem rede):

```bash
prismanage agent guard here --fast
```

## Regras

1. **Se o guarda retornar ok (✓):** pode prosseguir com o comando planejado.
2. **Se o guarda retornar warn (⚠) no working dir principal:**
   - NAO execute comandos de sync/reescrita no dir principal.
   - Use uma worktree isolada:
     ```bash
     prismanage agent sync start <nome-da-task>
     ```
3. **Worktrees isoladas:** o guarda permite sync/reescrita livremente (cada agente e dono da sua arvore).

## Compatibilidade com Claude Code

Os hooks nativos do Claude Code continuam ativos em `.claude/hooks/`:

- `pretool-guard.mjs` — bloqueia comandos Bash arriscados no dir principal sujo.
- `session-guard.mjs` — injeta aviso de colisao no inicio da sessao.

Este skill e o comando `agent guard here` sao a contraparte manual/deterministica para o Kimi Code, mas tambem podem ser usados no Claude quando necessario.

## 📋 Hooks — Cheatsheet para Agentes

**Leia `.claude/hooks/HOOKS-CHEATSHEET.md`** para entender como os hooks funcionam e como se portar.

### Regra de ouro

Comandos `prismanage` **SÃO SEMPRE PERMITIDOS** (exceto `sync done`/`agent sync finish` sem persona orquestrador).

Os hooks bloqueiam apenas:
- **git/gh cru de publicação** (`git push`, `gh pr create`, `gh pr merge`, `gh issue create`, `git worktree add`)
- **npm/yarn/bun** (use `pnpm`)
- **git de sync/reescrita** em árvore suja no dir principal (`stash/pull/merge/rebase/checkout/switch`)
- **git commit** em master no dir principal (use worktree isolada)

### Se você recebeu deny

**Leia a mensagem de deny inteira** — ela explica:
1. O que foi bloqueado e por quê
2. Qual comando `prismanage` usar no lugar
3. Como se portar no futuro

### Exemplos

```bash
# ❌ ERRADO (bloqueado):
git push origin master              # → use: prismanage github sync push
gh pr create --title "..."          # → use: prismanage github sync pr "..."
gh pr merge 42                      # → use: prismanage github sync done "..."
npm install                         # → use: pnpm install

# ✅ CERTO (permitido):
prismanage github sync push         # permitido
prismanage github sync pr "fix"     # permitido
prismanage github check context     # permitido
prismanage list                     # permitido
git status / git log / git diff     # permitido (read-only)
git add packages/cli/src/foo.mjs    # permitido (arquivo específico)
```
