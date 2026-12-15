# Sistema de Worktrees

> **Pergunta canônica:** "SDK vs manual, radar de colisão, merge, master-fixo?"
>
> O sistema de worktrees do senescal tem 2 modos: **SDK** (ciclo automático via
> Agent SDK do Claude Code) e **manual** (ciclo manual via `senescal agent sync
> start`, para multi-CLI sem SDK como Kimi e Z.AI). Ambos compartilham a mesma
> camada de observação: radar de colisão, merge seguro, guards e limpeza.
>
> **Replicação:** as seções `[MOLDE]` são reutilizáveis por outros repos que
> adotarem a convenção. As `[ESPECÍFICO]` descrevem o senescal — outros repos
> as reescrevem com os próprios caminhos/contratos.

---

## 1. O que é `[MOLDE]`

O sistema de worktrees é a infraestrutura que permite a **múltiplos agentes
(sessões de IA) trabalharem em paralelo** no mesmo repositório sem se
atropelarem. Cada agente recebe uma **branch isolada** e um **working directory
próprio** (uma git worktree), compartilhando o mesmo `.git` (object store).

O valor não está em "criar worktrees" — `git worktree add` já faz isso. O valor
está em **5 serviços por cima**:

1. **Registro** — metadata local de quem existe, qual branch, qual tarefa.
2. **Radar de colisão** — detecção de arquivos tocados por 2+ agentes.
3. **Merge seguro** — integração sem conflitos, com status `conflict`/`pending`/`merged`.
4. **Guards** — proteção do dir principal contra escrita paralela.
5. **GC** — limpeza de worktrees órfãs, dangling e registros fantasmas.

Fronteiras de propriedade (quem é dono de cada diretório, qual gatilho cria cada
coisa) estão documentadas em
[`docs/arquitetura/camadas/fronteiras-de-propriedade.md`](../camadas/fronteiras-de-propriedade.md).
Este doc **complementa**, não reescreve.

---

## 2. Dois modos `[MOLDE]`

| | SDK (Agent SDK do Claude Code) | Manual (senescal) |
|---|---|---|
| **Diretório** | `.claude/worktrees/` | `worktrees/<nome>/` |
| **Branch** | `worktree-<task-id>` (opaca) | `agent/<nome>` (legível) |
| **Ciclo de vida** | Automático (SDK cria/destrói) | Manual (`start`/`merge`/`finish`/`remove`) |
| **Quem cria** | Claude Code via `isolation: 'worktree'` | `senescal agent sync start <nome>` |
| **Registro** | Não usa `.registry.json` | Usa `.registry.json` em `worktrees/` |
| **Quando usar** | Sessão/subagente do Claude Code | Multi-CLI sem SDK (Kimi, Z.AI) |
| **Radar** | Visível via `listSessions()` | Visível via `listAgents()` |

**Árvore de decisão:**

```
Sou uma sessão / subagente do Claude Code?
├── SIM → worktree SDK (isolation:'worktree'). Ciclo automático.
└── NÃO (Kimi / Z.AI / outra CLI sem SDK)
          → worktrees/<nome> via `senescal agent sync start`. Ciclo manual.
```

Ambos os modos compartilham a camada de **observação** (radar, merge, guards,
GC). O radar (`agent check status`) enxerga as duas famílias sem distinção —
chaveada por `id` qualificado (`agent/<n>` vs `claude/<n>`) para não fundir
sessões de sources diferentes com o mesmo nome.

---

## 3. Comandos de gestão `[ESPECÍFICO]`

O ciclo de vida manual tem 6 comandos, todos no domínio `agent`:

### Criação

```bash
senescal agent sync start <nome> [--base <ref>] [--task "descrição"]
```

Cria branch `agent/<nome>` + worktree em `worktrees/<nome>/`. O provisionamento
mora em `src/agent/lib/provision.mjs` (extraído do `start.mjs`, decisão D-06):

- `git worktree add -b agent/<nome> <path> <base>` — cria a worktree.
- Registry — grava metadata (branch, base, task, path, createdAt) em
  `worktrees/.registry.json` via `registrySet()` com file-lock.
- `.agent-owner` — marca posse da worktree com nonce único (pre-commit bloqueia
  commits sem o nonce correspondente em `~/.senescal/sessions/`).
- `.env` — cópia best-effort da raiz para a worktree (desligável com `--no-env`).
- `node_modules` — junction (Windows) / symlink de dir (Unix) apontando pro
  `node_modules` da raiz (desligável com `--no-node-modules`).
- `--install` — `pnpm install --prefer-offline` + `prisma generate` (se schema
  existir). Streaming da última linha; falha = warn (worktree fica criada).

Gate master-fixo: `requireDetachedMain()` bloqueia a criação se o dir principal
está attached em `master` (força o operador a rodar `detach` primeiro).

### Merge

```bash
senescal agent sync merge <nome> [--dry-run]
```

Integra `agent/<nome>` na branch de integração (`master`). Implementado em
`src/agent/sync/merge.mjs`, que chama `mergeAgent()` de `worktree.mjs`:

1. **Preview** — `git merge-tree --write-tree --name-only` prevê conflitos SEM
   tocar em nada.
2. **Se conflito** → não faz nada, devolve os arquivos conflitantes.
3. **Se `master` está checked-out em outra worktree** → NÃO move o ref; devolve
   status `pending` (explicado na §5).
4. **Se livre** → cria worktree efêmera `_integration`, faz `merge --no-ff`,
   avança o ref via `update-ref`, remove a worktree efêmera.

### Finalização

```bash
senescal agent sync finish <nome>     # merge + remove worktree + apaga branch
senescal agent sync remove <nome>     # remove worktree + apaga branch (sem merge)
```

`teardownAgent()` de `worktree.mjs` executa:
1. **Desvincula junctions de `node_modules`** ANTES de `git worktree remove`
   (proteção contra data-loss no Windows — ver §9).
2. `git worktree remove` — remove o diretório.
3. `git worktree prune` — limpa metadata do `.git`.
4. `git branch -d` — apaga a branch (só se já mergeada; `-D` com `--force`).
5. `registryDelete()` — remove entrada do registry.

### Limpeza

```bash
senescal agent sync prune [--dry-run]
```

GC seguro (detalhado na §9). Remove apenas dirs vazios/dangling e entradas
fantasmas do registry — **nunca** apaga worktrees git reais.

### Detach (modelo master-fixo)

```bash
senescal agent sync detach [--dry-run] [--ide]
```

Coloca o dir principal em detached HEAD no topo de `master` (detalhado na §6).

---

## 4. Radar de colisão `[ESPECÍFICO]`

O radar detecta **arquivos tocados por 2+ agentes** — risco de conflito no
merge. Implementado em `src/agent/check/status.mjs`, consumindo:

- `listSessions(ctx)` — une agentes senescal (`listAgents()`) com sessões do
  Claude Code (worktrees em `.claude/worktrees/`). Cada entrada tem `id`
  qualificado (`agent/<n>` | `claude/<n>`) para evitar fusão entre sources.
- `agentFiles(ctx, agent)` — coleta arquivos tocados:
  - **Commitados:** `git diff --name-only <base>...<branch>` (só quando base e
    branch existem — sessões claude-code detached pulam esta parte).
  - **Não-commitados:** `git status --porcelain` na worktree do agente.
- `detectOverlaps(ctx, agents)` — cruza os arquivos de todas as sessões e
  devolve os tocados por 2+:

```javascript
// worktree.mjs — detectOverlaps (simplificado)
const map = new Map(); // arquivo → Map<id, label>
for (const a of agents) {
  for (const f of agentFiles(ctx, a)) {
    if (!map.has(f)) map.set(f, new Map());
    map.get(f).set(a.id, labelOf(a));
  }
}
// retorna só arquivos com 2+ agentes
```

O radar também reporta o estado do dir principal (attached/detached) via
`mainDirAttachment(ctx)` — advisory que avisa quando `master` está preso numa
worktree e os merges vão dar `pending`.

**Uso:**

```bash
senescal agent check status             # radar geral (todos os agentes)
senescal agent check status <nome>      # arquivos de um agente específico
senescal agent check list               # lista completa (sujo, ahead/behind, órfão, persona)
```

---

## 5. Merge seguro `[ESPECÍFICO]`

`mergeAgent()` em `worktree.mjs` retorna um de três status:

| Status | Significado | Ação do operador |
|---|---|---|
| `conflict` | Conflito previsto (preview via `git merge-tree`) | Resolver conflitos na worktree do agente |
| `pending` | Merge limpo, mas `master` está checked-out em outra worktree | Rodar `senescal agent sync detach` e tentar de novo |
| `merged` | Merge realizado com sucesso | Continuar o fluxo (push, PR, done) |

**Por que `pending` existe:** `master` checked-out numa worktree (ex.: dir
principal na aba 1) impede o fast-forward. O `mergeAgent()` usa uma worktree
efêmera `_integration` para fazer o merge, mas se `master` está em uso por
outra worktree, `git worktree add` no caminho de integração falharia. Então o
comando **não tenta** — devolve `pending` com instrução de como liberar o ref.

O preview de conflitos usa `git merge-tree --write-tree --name-only` (git ≥
2.38) — purely read-only, zero risco:

```javascript
// worktree.mjs — previewMerge (simplificado)
const res = git(['merge-tree', '--write-tree', '--name-only',
  cfg.integrationBranch, branchName(ctx, name)], { cwd: ctx.paths.root });
// status 0 = merge limpo; status 1 = conflitos (lista de arquivos)
```

---

## 6. Modelo master-fixo `[MOLDE]`

**Problema:** se o dir principal está com `master` checked-out, os merges de
agente dão `pending` (a branch está "presa" — nenhuma worktree pode avançá-la).
O modelo master-fixo resolve isto com uma regra simples:

> **Nenhuma worktree segura `master` como branch checked-out.** O dir principal
> roda **detached** no topo de `master`; todo trabalho acontece em worktrees
> de agente.

O comando `senescal agent sync detach` implementa isto:

1. Verifica se o dir principal é realmente o principal (1ª entrada do
   `git worktree list --porcelain`).
2. Verifica se `master` existe localmente (`show-ref`).
3. Se já detached no topo de `master` → no-op idempotente.
4. Se árvore suja → **recusa** (não arrisca clobberar trabalho não commitado).
5. Se limpo → `git checkout --detach HEAD` no topo de `master` (via
   `detachAtRef()` de `lib/git.mjs`).

**Pós-merge:** após um merge de agente, `master` avança. O dir principal
detached fica atrás. Re-rodar `senescal agent sync detach` re-posiciona no
novo topo (refresh da árvore principal).

**Gate de criação:** `requireDetachedMain()` em `worktree.mjs` bloqueia
`agent sync start` se o dir principal não está detached no topo de `master`.
Escape hatch: `--force` (loga warn e permite).

**Variante `--ide`:** detacha só a worktree IDE (`worktrees/ide`), sem tocar no
dir principal. Usado pelo `github sync done` antes do merge para liberar
`master` sem afetar a aba principal.

---

## 7. Integração com remoto `[MOLDE]`

Governada pelo bloco `git` em `.senescal/config.json` (`autoSync` default
`true`, `remote` default `origin`):

```json
{
  "git": {
    "autoSync": true,
    "remote": "origin"
  }
}
```

**`agent sync start` com `autoSync` ativo:**

1. Roda `git fetch origin` (atualiza refs remotas).
2. Cria a worktree a partir de `origin/<integrationBranch>` — worktree nasce
   atualizada, mesmo que o `master` local esteja velho.
3. Desligável com `--no-sync` (usa `master` local como base).

**`github sync done` com `autoSync` ativo:**

1. Roda `git fetch origin`.
2. Fast-forward de `master` local **só se** estiver em `master` com árvore
   limpa.
3. Caso contrário → sincroniza o remote-tracking sem tocar na working tree.

**Por que `fetch` sim, `pull` não:** `fetch` só mexe em refs e object-store
(seguro com árvore suja e compartilhada entre worktrees). `pull` no dir
principal é perigoso quando outra aba está editando — pode mudar arquivos sob o
agente.

---

## 8. Guards `[ESPECÍFICO]`

Os hooks protegem o dir principal contra escrita paralela. Implementados
como rules modulares no entry-point `packages/cli/templates/claude/hooks/entry-points/run.mjs`
+ `rules/` (`dirty-tree`, `protected-branch`, `persona-guard`; escrita de
arquivo no dir principal é negada por `master-write-guard`):

**Gate 1 — árvore suja:** bloqueia 6 verbos git de sync/reescrita
(`stash`/`pull`/`merge`/`rebase`/`checkout`/`switch`) — e `reset --hard`
(`dirty-tree.mjs:isRisky`) — quando o dir principal está SUJO. Este é o gate
que preveniu o conflito de stash-pop do `calendar.tsx`.

**Gate 2 — começar isolado:** bloqueia início de trabalho (`checkout -b`,
`switch -c`, `commit` — só esses, `protected-branch.mjs:isStarting`) no dir
principal quando está em branch
protegida, atrás da integração, ou não detached no topo dela. Redireciona
para `agent sync start`.

**Gate 0 — persona:** bloqueia comandos sensíveis (`sync done`, `agent sync
finish/merge`, `gh pr merge`) quando a persona da sessão ≠ `orquestrador`.
Resolução via `senescal agent sync session list --json` (sem rede).

**Fail-open:** qualquer erro nos gates → `exit 0` (permite). Um hook com bug
**nunca** bloqueia trabalho legítimo — só nega com sinais explícitos de
violação.

**Regra do alvo `-C`:** um `git -C <path>` cujo alvo resolve FORA do cwd da
sessão é ignorado pelos gates — a operação age em outra árvore, cujo dono é
outro agente. Alvo ausente ou apontando ao próprio cwd → gates valem.

```javascript
// rules/dirty-tree.mjs — verbos bloqueados pelo Gate 1
const RISKY_GIT_SUBS = new Set(['stash', 'pull', 'merge', 'rebase', 'checkout', 'switch']);
export function isRisky(cmd, cwd) { /* ... */ }
// Gate 1 (rules/dirty-tree.mjs:isRisky): reset --hard também é risky (não é isStarting do Gate 2)
```

Worktrees isoladas **nunca** disparam os gates 1/2 — o agente é dono da própria
árvore (`isMain === false` → gates não se aplicam).

---

## 9. Windows/EMPI `[ESPECÍFICO]`

No Windows, worktrees têm peculiaridades que exigem cuidado especial:

### Junction de `node_modules` e data-loss

`agent sync start` cria **junctions** (Windows) ou **symlinks de diretório**
(Unix) de `node_modules` apontando pro `node_modules` da raiz — alternativa leve
ao `pnpm install` completo na worktree.

**O perigo:** `git worktree remove` **segue o reparse-point do junction** e
**apaga o alvo** — o `node_modules` do dir principal (observado em produção,
arrastou o working tree principal junto).

**A cura:** `unlinkNodeModulesLinks()` em `worktree.mjs` desvincula os junctions
**antes** de `git worktree remove`:

```javascript
// worktree.mjs — unlinkNodeModulesLinks (simplificado)
for (const rel of discoverNodeModulesDirs(wtPath)) {
  const linkPath = path.join(wtPath, rel, 'node_modules');
  if (!fs.lstatSync(linkPath).isSymbolicLink()) continue; // dir real → deixa o git
  try { fs.unlinkSync(linkPath); } catch { fs.rmdirSync(linkPath); } // junction
}
```

Um `node_modules` REAL na worktree (não-symlink) é deixado intacto — o git o
remove com segurança.

### `agent sync prune` é junction-safe

O prune também opera sobre diretórios que podem conter junctions. Além disso:

- **Guarda de escopo:** `isInsideWorktreeRoots()` verifica que o path está
  ESTRITAMENTE dentro de `worktrees/` ou `.claude/worktrees/` antes de qualquer
  `rmSync` — defesa em profundidade contra bug na classificação.
- **Nunca `rm -rf` manual:** o prune usa `rmSync` com `{ recursive: true,
  force: true }` apenas em dirs classificados como `ORPHAN_EMPTY` ou
  `ORPHAN_DANGLING` (nunca worktrees git reais).

### EOL/CRLF

Worktrees no Windows podem ter diferenças de EOL entre a raiz e as worktrees.
O `isDirty()` usa `{ ignoreEol: true }` para não falsamente reportar árvore
suja só por diferenças de CRLF/LF.

---

## 10. Como isso se replica `[MOLDE]`

Para adaptar este sistema a outro repositório:

1. **Config:** o bloco `agents` em `.senescal/config.json` tem 3 chaves:
   `worktreesDir` (default `worktrees`), `integrationBranch` (default
   `master`), `branchPrefix` (default `agent/`). Ajuste conforme a convenção
   do repo.
2. **`safeWorktreesDir()`** em `worktree.mjs` protege contra valores perigosos
   no config (`..`, paths absolutos, `.`) — o GC varreria subdiretórios da
   raiz (docs/, dist/) se o `worktreesDir` apontasse para lá.
3. **O radar é agnóstico de source:** `listSessions()` une qualquer família de
   worktree (senescal + claude-code). Para adicionar uma terceira fonte
   (ex.: Cursor), basta estender `listSessions()` com um novo bloco de
   descoberta — o resto do radar/merge/GC funciona sem mudança.
4. **O modelo master-fixo depende de `detachAtRef()`** em `lib/git.mjs` —
   função compartilhada que o `sync done` também usa. Se o repo usa `main` em
   vez de `master`, basta mudar `integrationBranch` no config.
5. **O prune nunca apaga worktrees git reais** — apenas dirs vazios/dangling e
   entradas fantasmas do registry. Worktrees mergeadas são reportadas como
   AVISO; o encerramento é manual via `sync finish`/`remove`. Esta invariant
   vale para qualquer repo que adotar a convenção.

---

## Fontes canônicas

| Documento | O que carrega |
|---|---|
| [`fronteiras-de-propriedade.md`](../camadas/fronteiras-de-propriedade.md) | Quem é dono de cada diretório, gatilho de criação |
| [`hooks.md`](hooks.md) | Sistema de hooks (fail-open, gates, registry) |
| [`agents.md`](agents.md) | Personas, papéis, roster multi-agente |
| `src/agent/lib/worktree.mjs` | Hotspot de I/O — todas as operações de worktree |
| `src/agent/lib/worktrees.mjs` | Reconciliação PURA (GC) — 100% testável |
| `src/agent/lib/provision.mjs` | Provisionamento de worktree (D-06) |
| `src/agent/sync/merge.mjs` | Merge de agente (conflict/pending/merged) |
| `src/agent/sync/start.mjs` | Criação de worktree manual |
| `src/agent/sync/detach.mjs` | Modelo master-fixo |
| `src/agent/sync/prune.mjs` | GC seguro (junction-safe) |
| `src/agent/check/status.mjs` | Radar de colisão |
| `src/agent/check/list.mjs` | Lista de agentes + sessões + colisões de persona |
