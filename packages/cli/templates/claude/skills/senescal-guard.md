---
name: senescal-guard
description: |
  Guarda anti-colisão multi-sessão para Claude e Kimi — use SEMPRE antes de rodar git de sync/reescrita no working dir do repo {{REPO_NAME}}: "git checkout", "git switch", "git pull", "git merge", "git rebase", "git stash", "git stash pop", "git reset --hard", ou publicar com `senescal github sync push`, `senescal github sync pr`, `senescal github sync done`, `senescal agent sync start`. Primeiro rode `senescal agent guard here` e só prossiga se ele retornar ok.
senescal_version: {{SENESCAL_VERSION}}
agent_revision: 1
---

## Quando usar

Antes de executar qualquer comando git de **sync ou reescrita** no working dir atual:

- `git checkout`, `git switch`
- `git pull`, `git merge`, `git rebase`
- `git stash`, `git stash pop`
- `git reset --hard`
- `senescal github sync push`
- `senescal github sync pr`
- `senescal github sync done`
- `senescal agent sync start`
- `senescal agent sync finish`
- `senescal agent sync merge`
- `senescal agent sync remove`

## Comando

```bash
senescal agent guard here
```

Use `--fast` para pular o fetch (mais rápido, sem rede):

```bash
senescal agent guard here --fast
```

## Regras

1. **Se o guarda retornar ok (✓):** pode prosseguir com o comando planejado.
2. **Se o guarda retornar warn (⚠) no working dir principal:**
   - NÃO execute comandos de sync/reescrita no dir principal.
   - Use uma worktree isolada:
     ```bash
     senescal agent sync start <nome-da-task>
     ```
3. **Worktrees isoladas:** o guarda permite sync/reescrita livremente (cada agente é dono da sua árvore).

## Compatibilidade com Claude Code

Os hooks nativos do Claude Code continuam ativos em `.claude/hooks/`, rodando pela **engine modular**: ponto de entrada `entry-points/run.mjs`, regras em `rules/` (ex.: lock de comandos crus, árvore suja, guarda de branch protegida). Esta skill e o comando `senescal agent guard here` são a contraparte manual/determinística para o Kimi Code, mas também podem ser usados no Claude quando necessário.

## Se você recebeu deny

Leia a mensagem de deny inteira — ela diz o que foi bloqueado, por quê, e qual comando `senescal` usar no lugar. Depois leia `.claude/hooks/HOOKS-CHEATSHEET.md` na íntegra: é a fonte única do comportamento dos hooks (não copie as regras para cá).

Exemplos mínimos:

- ❌ `git push origin master` → use `senescal github sync push`
- ✅ `senescal github sync push` (permitido)
- ✅ `git status` (read-only, permitido)
