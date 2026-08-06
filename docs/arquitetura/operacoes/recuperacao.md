# Recuperação de erros

> **Público:** humano coordenador que se deparou com um erro e precisa saber o que fazer.  
> **Pergunta que responde:** "Algo deu errado — e agora?"
>
> Este doc é um guia de troubleshooting para os erros mais comuns ao operar o prismanage. Organizado por **sintoma** (o que você vê) → **causa** (por que aconteceu) → **solução** (como resolver).

---

## 1. Conflitos de merge

### Sintoma

Você roda `prismanage agent sync merge <nome>` e vê:

```
CONFLICT (content): Merge conflict in src/lib/utils.mjs
Automatic merge failed; fix conflicts and then commit the result.
```

### Causa

Dois agentes (ou você e um agente) editaram o **mesmo arquivo** em worktrees diferentes, e as mudanças são incompatíveis (mesmas linhas, conteúdo diferente).

### Solução

1. **Abra o arquivo com conflito** (`src/lib/utils.mjs` no exemplo)
2. **Procure os marcadores de conflito:**
   ```
   <<<<<<< HEAD
   // versão do master
   =======
   // versão da worktree
   >>>>>>> agent/nome
   ```
3. **Decida manualmente** qual versão manter (ou combine ambas)
4. **Remova os marcadores** (`<<<<<<<`, `=======`, `>>>>>>>`)
5. **Commite o resultado:**
   ```bash
   git add src/lib/utils.mjs
   git commit -m "merge: resolve conflito em utils.mjs"
   ```
6. **Continue o merge:**
   ```bash
   prismanage agent sync merge <nome>
   ```

**Prevenção:** antes de começar trabalho paralelo, rode `prismanage agent check status` para ver se há overlap de arquivos. Se houver, coordene: um agente espera o outro terminar, ou dividam os arquivos.

---

## 2. PR já existe (sync pr "already exists")

### Sintoma

Você roda `prismanage github sync pr "titulo"` e vê:

```
✗ PR already exists for branch feat/issue-123
```

### Causa

O `sync pr` tentou criar um PR, mas já existe um PR aberto para essa branch. Isso acontece quando:
- Você rodou `sync pr` duas vezes (retry)
- O PR foi criado manualmente (gh pr create)
- O PR foi criado por outro agente/sessão

### Solução

1. **Verifique o PR existente:**
   ```bash
   gh pr view feat/issue-123
   ```
2. **Se o PR está correto** (título, descrição, milestone), siga para o próximo passo do fluxo:
   ```bash
   prismanage github sync state <N> review
   ```
3. **Se o PR precisa de ajustes**, edite localmente e faça push:
   ```bash
   # edite arquivos
   git add <arquivos>
   git commit -m "fix: ajusta PR"
   prismanage github sync push
   ```
   O PR existente é atualizado automaticamente.

**Não rode `sync pr` novamente** — ele não cria PR duplicado, mas também não atualiza o PR existente. Use `gh pr edit` se precisar mudar título/descrição.

---

## 3. Agente órfão (worktree sem branch)

### Sintoma

Você roda `prismanage agent check list` e vê:

```
agent/nome  worktrees/nome  ⚠ órfão (branch deletada, worktree existe)
```

### Causa

A branch do agente foi deletada (ex: `git branch -D agent/nome`), mas a worktree (`worktrees/nome/`) ainda existe. Isso acontece quando:
- Você deletou a branch manualmente sem remover a worktree
- O `agent sync finish` falhou no meio (branch deletada, worktree não removida)
- Crash do git/Claude Code durante cleanup

### Solução

**Opção 1 — Remover a worktree órfã** (se o trabalho já foi integrado ou não é mais necessário):

```bash
prismanage agent sync remove <nome> --force
```

**Opção 2 — Recuperar o trabalho** (se há commits não integrados na worktree):

1. **Entre na worktree:**
   ```bash
   cd worktrees/<nome>
   ```
2. **Veja os commits:**
   ```bash
   git log --oneline
   ```
3. **Crie uma branch temporária** para salvar o trabalho:
   ```bash
   git checkout -b recovery/<nome>
   ```
4. **Volte ao dir principal** e decida o que fazer:
   - Integrar manualmente: `git merge recovery/<nome>`
   - Criar PR: `gh pr create --head recovery/<nome>`
   - Descartar: `git branch -D recovery/<nome>` + `prismanage agent sync remove <nome> --force`

---

## 4. Stash-pop conflitante

### Sintoma

Você roda `git stash pop` e vê:

```
CONFLICT (content): Merge conflict in src/lib/utils.mjs
The stash entry is preserved as 'refs/stash'
```

### Causa

O stash contém mudanças que conflitam com o estado atual do working dir. Isso acontece quando:
- Você fez stash, depois puxou mudanças do remoto (git pull)
- Outro agente editou os mesmos arquivos enquanto você estava com stash
- Você editou os arquivos após o stash (antes do pop)

### Solução

1. **Abra o arquivo com conflito** e resolva manualmente (igual ao caso 1)
2. **Commite ou descarte as resoluções:**
   ```bash
   git add <arquivos resolvidos>
   git commit -m "merge: aplica stash com resoluções"
   ```
3. **Remova o stash** (se aplicou com sucesso):
   ```bash
   git stash drop
   ```

**Prevenção:** evite `git stash` no dir principal compartilhado. Use worktree isolada para trabalho temporário. Se precisar de stash, commite antes de puxar mudanças do remoto.

---

## 5. Hook bloqueia comando legítimo

### Sintoma

Você tenta rodar um comando e vê:

```
✗ Fluxo travado no prismanage: comando cru de publicacao detectado
```

Ou:

```
✗ Árvore suja (arquivos não commitados) no working dir principal
```

### Causa

Um hook do Claude Code (`prismanage-lock`, `dirty-tree`, `protected-branch`) bloqueou o comando porque ele viola uma regra de segurança. Isso acontece quando:
- Você tenta `git push` direto (hook `prismanage-lock`)
- Você tenta `git pull` com árvore suja (hook `dirty-tree`)
- Você tenta commitar no master (hook `protected-branch`)

### Solução

**Opção 1 — Usar o comando correto** (recomendado):

| Comando bloqueado | Use em vez |
|---|---|
| `git push` | `prismanage github sync push` |
| `gh pr create` | `prismanage github sync pr` |
| `gh issue create` | `prismanage github make issue` |
| `git pull` com árvore suja | Commite primeiro, ou use worktree |
| `git commit` no master | Detache master: `prismanage agent sync detach` |

**Opção 2 — Desativar o hook temporariamente** (se o comando é legítimo e não há alternativa):

1. **Edite `.claude/hooks/config.json`:**
   ```json
   {
     "rules": {
       "prismanage-lock": {
         "enabled": false  // ← desativa temporariamente
       }
     }
   }
   ```
2. **Rode o comando:**
   ```bash
   git push  # agora funciona
   ```
3. **Reative o hook** (não esqueça!):
   ```json
   {
     "rules": {
       "prismanage-lock": {
         "enabled": true  // ← reativa
       }
     }
   }
   ```

**Nunca desative hooks permanentemente** — eles protegem contra colisões e trabalho perdido.

---

## 6. Worktree travada (Windows)

### Sintoma

Você tenta remover uma worktree e vê:

```
fatal: 'worktrees/nome' is not a working tree
```

Ou:

```
Directory not empty
```

### Causa

No Windows, arquivos podem estar travados por processos (node, git, VS Code). Isso impede o git de remover a worktree.

### Solução

1. **Feche todos os processos que podem estar usando a worktree:**
   - VS Code (se aberto na worktree)
   - Claude Code (se rodando na worktree)
   - Node.js (se houver servidor rodando)
   - Git Bash (se aberto na worktree)

2. **Tente remover novamente:**
   ```bash
   prismanage agent sync remove <nome> --force
   ```

3. **Se ainda falhar, use o `agent sync prune`:**
   ```bash
   prismanage agent sync prune
   ```
   Esse comando varre worktrees dangling e remove com cuidado (junction-safe no Windows).

4. **Último recurso — reinicie o computador** (se nada funcionar):
   - Reinicia todos os processos
   - Libera todos os locks de arquivo
   - Tente remover novamente após reboot

**Nunca use `rm -rf` manualmente** — pode corromper o `.git` compartilhado.

---

## 7. Sync done falha (master em uso)

### Sintoma

Você roda `prismanage github sync done` e vê:

```
✗ master is checked out in another worktree
```

### Causa

O dir principal (ou outra worktree) está com `master` checked-out. O `sync done` precisa fazer fast-forward do `master`, mas não pode enquanto ele estiver em uso.

### Solução

**Opção 1 — Detachar o master** (recomendado, modelo master-fixo):

```bash
prismanage agent sync detach
```

Isso faz `git checkout --detach HEAD` no dir principal, liberando o ref `master`. Depois rode `sync done` novamente.

**Opção 2 — Fechar a worktree que está usando master:**

1. **Descubra qual worktree está com master:**
   ```bash
   git worktree list
   ```
2. **Entre na worktree e detacha:**
   ```bash
   cd <path-da-worktree>
   git checkout --detach HEAD
   ```
3. **Volte ao dir principal** e rode `sync done`.

**Prevenção:** use o modelo master-fixo desde o início. O dir principal deve estar sempre em detached HEAD no topo de master (`prismanage agent sync detach`).

---

## 8. Para se aprofundar

- **Ciclo de vida** — `docs/arquitetura/operacoes/ciclo-de-vida.md` — onde cada erro pode acontecer no fluxo
- **Gates e hooks** — `docs/arquitetura/operacoes/gates-e-hooks.md` — como os hooks bloqueiam (e como desbloquear)
- **Modelo de isolamento** — `docs/arquitetura/operacoes/isolamento.md` — como evitar colisões com worktrees
- **Papéis de agente** — `docs/arquitetura/operacoes/papeis.md` — quem pode ajudar a resolver cada erro
