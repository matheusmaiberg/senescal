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
