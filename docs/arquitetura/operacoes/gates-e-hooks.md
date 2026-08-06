# Gates e hooks

> **Público:** humano coordenador que opera o prismanage e quer entender o que trava o que.  
> **Pergunta que responde:** "Por que esse comando foi bloqueado — e como desbloquear?"
>
> Este doc descreve todos os mecanismos de gate do prismanage: hooks do Claude Code, git hooks, plugins `when:`, e guards. Organizado por **momento do fluxo** (quando cada um dispara), com exemplos de customização e troubleshooting inline.

---

## 1. O que são gates e hooks

**Gate** = qualquer mecanismo que **bloqueia** ou **avisa** antes de uma ação.  
**Hook** = script que roda automaticamente em eventos específicos (início de sessão, antes de comando, antes de commit, etc.).

O prismanage tem **4 tipos de mecanismos** que atuam como gates:

| Mecanismo | Quem dispara | Quando | Onde vive |
|---|---|---|---|
| **Hooks do Claude Code** | Harness do Claude Code | Eventos de sessão (SessionStart, PreToolUse, PostToolUse, SessionEnd) | `.claude/hooks/` |
| **Git hooks** | Git | Eventos do git (pre-commit, pre-push) | `.git/hooks/` ou `prismanage/hooks/` |
| **Plugins `when:`** | CLI `prismanage` | Comandos manuais ou automáticos | `src/<domain>/<action>/<subcommand>.mjs` |
| **Guards** | Hooks do Claude Code | Antes de comandos específicos | `.claude/hooks/rules/` |

Todos seguem o princípio **fail-open**: um hook com bug **nunca** bloqueia trabalho legítimo — só nega quando há sinais explícitos de violação.

---

## 2. Organização por momento do fluxo

### 2.1 Durante a sessão (SessionStart / SessionEnd)

**SessionStart** — dispara na abertura da sessão, `/clear`, `/compact`:

| Hook | Prioridade | O que faz |
|---|---|---|
| `session-rehydrate` | 30 | Re-injeta estado após `/clear` (branch, roster, fila) + anuncia recursos novos |
| `session-identity` | 20 | Registra identidade da sessão no registry de personas |
| `gh-scopes` | 10 | Avisa se faltam scopes no `gh auth` (ex: `read:project`) |

**SessionEnd** — dispara no fim real da sessão (`/clear`, logout, fechar):

| Hook | Prioridade | O que faz |
|---|---|---|
| `session-cleanup` | 10 | Remove sessão do registry (libera persona) |

**Troubleshooting inline:** Se o `session-identity` falhar (ex: `prismanage agent check session` sem rede), o hook degrada para `null` e permite a sessão continuar (fail-open). Você pode trabalhar sem persona registrada, mas comandos sensíveis (`sync done`, `agent sync finish`) podem ser bloqueados pelo `persona-guard`.

---

### 2.2 Antes de comandos (PreToolUse — Bash)

**PreToolUse** — dispara antes de toda execução do Bash tool. É aqui que a maioria dos gates atua:

| Hook | Prioridade | O que bloqueia | Como desbloquear |
|---|---|---|---|
| `persona-guard` | 200 | Comandos sensíveis (`sync done`, `agent finish/merge`, `gh pr merge`) quando persona ≠ orquestrador | Registre persona com `prismanage agent check persona <role>` |
| `prismanage-lock` | 100 | 5 verbos cru (`pr create`, `pr merge`, `issue create`, `push`, `worktree add`) | Use comandos do `prismanage` em vez de `git`/`gh` cru |
| `package-manager` | 90 | `npm`, `yarn`, `bun`, `npx` (repo usa pnpm) | Use `pnpm install`, `pnpm --filter`, `pnpm exec` |
| `dirty-tree` | 80 | Sync/reescrita (`stash`, `pull`, `merge`, `rebase`, `checkout`, `switch`) em árvore suja no dir principal | Commite o trabalho, ou use worktree isolada |
| `protected-branch` | 70 | Início de trabalho (`commit`, `checkout -b`, `switch -c`) em branch protegida / behind / não detached | Detache master com `prismanage agent sync detach`, ou use worktree |

**Troubleshooting inline:** Se você vê "Fluxo travado no prismanage: comando cru de publicacao detectado", o `prismanage-lock` bloqueou. Isso acontece quando você tenta `git push`, `gh pr create`, etc. A solução é usar o comando equivalente do `prismanage` (ex: `prismanage github sync push` em vez de `git push`). Se precisar **mesmo** do comando cru (ex: `gh pr view` para debug), edite `.claude/hooks/config.json` → `prismanage-lock.enabled: false` temporariamente.

---

### 2.3 Depois de comandos (PostToolUse — Bash)

**PostToolUse** — dispara depois de toda execução do Bash tool:

| Hook | Prioridade | O que faz |
|---|---|---|
| `clear-hint` | 50 | Após `sync done` bem-sucedido, sugere `/clear` (fronteira de contexto) |

**Troubleshooting inline:** Se o `clear-hint` sugere `/clear` mas você quer continuar na mesma sessão, ignore. O `/clear` é recomendado para evitar poluição de contexto, mas não é obrigatório.

---

### 2.4 Antes de commit (git hook pre-commit)

**pre-commit** — dispara antes de `git commit`. Configurado via `prismanage setup run hooks`:

| O que roda | Falha = |
|---|---|
| `prismanage content check conventions` | Commit bloqueado |
| `prismanage content check project-link` | Commit bloqueado |
| `prismanage content check console-log` | Commit bloqueado |
| `prettier --check` | Commit bloqueado |
| `prismanage build run full` | Commit bloqueado |

**Troubleshooting inline:** Se o pre-commit falha, o commit é bloqueado. Rode os checks manualmente para ver o erro específico (ex: `prismanage content check conventions`). Se precisar pular (ex: commit de emergência), use `git commit --no-verify` — mas isso é desencorajado. Investigue a causa raiz.

---

### 2.5 Antes de push (git hook pre-push + plugins when:)

**pre-push** — dispara antes de `git push`. Roda:

| O que roda | Falha = |
|---|---|
| `prismanage github check pr-issues` | Avisa sobre issues não relacionadas (não bloqueia) |
| Plugins com `when: ['pre-push']` | Depende do plugin |

**Plugins `when: ['pre-push']`** — rodam automaticamente antes do push:

| Plugin | O que faz |
|---|---|
| `frontmatter` | Valida frontmatter de specs (se .mdx/.tsx mudou) |
| Outros plugins configurados com `when: ['pre-push']` | Depende do plugin |

**Troubleshooting inline:** Se o `pr-issues` avisa sobre issues não relacionadas, você pode ignorar (é advisory). Se um plugin `when: ['pre-push']` falha, o push é bloqueado. Veja qual plugin falhou no output e corrija o problema.

---

### 2.6 Depois de commit (plugins when: post-build)

**post-build** — dispara depois de `prismanage build run full`:

| Plugin | O que faz |
|---|---|
| `schemas-jsonld` | Gera JSON-LD de schemas (se .mdx/.tsx mudou) |
| `api-json` | Gera API JSON (se entities mudou) |

Esses plugins são **não-bloqueantes** — geram artefatos, mas não falham o build.

---

## 3. Princípio fail-open detalhado

**Invariante:** um hook com bug **nunca** bloqueia trabalho legítimo. Toda decisão de bloqueio exige **sinais explícitos** de violação; qualquer erro no caminho de decisão degrada para "permite" silencioso.

### 3 camadas de proteção

**Camada 1 — Entry-point (`entry-points/run.mjs`):**

```javascript
try {
  await run([event]);
} catch {
  // fail-open: engine quebrou → permite
}
process.exit(0);
```

Se o entry-point quebra (ex: syntax error), o hook permite. Exemplo: se você editar `.claude/hooks/entry-points/run.mjs` e introduzir um erro, todos os hooks falham abertos — você pode trabalhar normalmente.

**Camada 2 — Engine (`engine/runner.mjs`):**

Cada rule roda dentro de `try/catch` próprio. Se uma rule quebra, é pulada, não propaga. Exemplo: se `dirty-tree` quebra (ex: `git status` falha por corrução do `.git`), a rule é pulada e você pode commitar.

**Camada 3 — Rule:**

Cada `matches()`/`execute()` deve ser puro e defensivo. Spawns e leituras de arquivo usam fail-open interno. Exemplo: se `prismanage agent check session --json` falha (sem rede), a rule `persona-guard` recebe `null` e permite.

### Exemplo prático

Você tenta `git push` no dir principal com árvore suja:

1. **Entry-point** recebe o payload do Claude Code
2. **Engine** carrega config e rules habilitadas para PreToolUse
3. **prismanage-lock** (priority 100) roda primeiro: detecta `git push` → bloqueia com mensagem "Use: prismanage github sync push"
4. Se `prismanage-lock` quebrar (ex: tokenizador falha), **dirty-tree** (priority 80) roda: detecta árvore suja → bloqueia com mensagem "Árvore suja — commite ou use worktree"
5. Se ambos quebrarem, entry-point catch → permite

Você vê a mensagem do primeiro hook que bloqueou (first-match). Se nenhum bloquear, o comando executa.

---

## 4. Customização com exemplos

### 4.1 Desativar hook temporariamente

Edite `.claude/hooks/config.json`:

```json
{
  "rules": {
    "prismanage-lock": {
      "enabled": false,  // ← desativa o lock
      "priority": 100,
      "message": "..."
    }
  }
}
```

**Exemplo real:** você precisa rodar `gh pr view 123` para debug. O `prismanage-lock` bloqueia `gh` cru. Solução: desative `prismanage-lock` temporariamente, rode o comando, reative depois.

### 4.2 Ajustar lista de branches protegidas

```json
{
  "rules": {
    "protected-branch": {
      "enabled": true,
      "priority": 70,
      "branches": ["main", "production", "release/*"]  // ← ajusta lista
    }
  }
}
```

**Exemplo real:** seu repo usa `main` em vez de `master`. Ajuste a lista para incluir `main`.

### 4.3 Permitir outros package managers

```json
{
  "rules": {
    "package-manager": {
      "enabled": true,
      "priority": 90,
      "allowed": ["pnpm", "npm"],  // ← permite npm também
      "exceptions": ["-g", "--global", "publish", "only-allow"],
      "readOnlyPrefixes": ["view", "info", "ping", "whoami", "owner", "dist-tag", "search", "ls", "list", "outdated"]
    }
  }
}
```

**Exemplo real:** você precisa rodar `npm view <package>` para debug. O hook já permite `npm view` (readOnlyPrefixes), mas se precisar de `npm install`, adicione `npm` ao `allowed`.

### 4.4 Desativar dirty-tree temporariamente

```json
{
  "rules": {
    "dirty-tree": {
      "enabled": false,  // ← desativa o gate de árvore suja
      "priority": 80
    }
  }
}
```

**Exemplo real:** você está no meio de um trabalho grande e precisa rodar `git stash` para testar algo. O `dirty-tree` bloqueia. Solução: desative `dirty-tree`, faça o stash, reative depois. **Cuidado:** isso remove a proteção contra stash-pop conflitante. Use com moderação.

### 4.5 Overrides por máquina (não commitado)

Crie `.prismanage/hooks-overrides.json` (gitignored):

```json
{
  "rules": {
    "prismanage-lock": { "enabled": false },
    "protected-branch": { "branches": ["main"] }
  }
}
```

Esse arquivo tem prioridade sobre `config.json` provisionado. Útil para ajustes locais sem tocar no arquivo commitado.

---

## 5. Relação entre mecanismos

```
Você digita um comando
  ↓
[PreToolUse hook do Claude Code]
  ├─ persona-guard (200) → bloqueia se persona errada
  ├─ prismanage-lock (100) → bloqueia comandos cru
  ├─ package-manager (90) → bloqueia npm/yarn
  ├─ dirty-tree (80) → bloqueia sync em árvore suja
  └─ protected-branch (70) → bloqueia início de trabalho em branch protegida
  ↓
[Comando executa]
  ↓
[PostToolUse hook do Claude Code]
  └─ clear-hint (50) → sugere /clear após sync done
  ↓
[Git hook pre-commit] (se for git commit)
  ├─ conventions check
  ├─ project-link check
  ├─ console-log check
  ├─ prettier
  └─ build
  ↓
[Commit criado]
  ↓
[Git hook pre-push] (se for git push)
  ├─ pr-issues check
  └─ plugins when: ['pre-push']
  ↓
[Push realizado]
  ↓
[Plugins when: ['post-build']] (se build rodou)
  ├─ schemas-jsonld
  └─ api-json
```

---

## 6. Para se aprofundar

- **Sistema de hooks (técnico)** — `docs/arquitetura/sistemas/hooks.md` — arquitetura modular, engine, rules, conditions, actions
- **Modelo de isolamento** — `docs/arquitetura/operacoes/isolamento.md` — como guards protegem o dir principal
- **Ciclo de vida** — `docs/arquitetura/operacoes/ciclo-de-vida.md` — onde os gates entram no fluxo
- **Papéis de agente** — `docs/arquitetura/operacoes/papeis.md` — persona-guard e autoridade de sessão
