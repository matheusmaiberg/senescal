> **Playbook de implementação**

## Estado atual (parseado)

**`packages/cli/src/agent/lib/provision.mjs:147-148`** (bug):

```javascript
const wtPath = name ? join(paths.root, cfg.worktreesDir, name) : join(paths.root, cfg.worktreesDir, branch);
const repoRoot = paths.root;
```

`paths.root` hoje significa "raiz da worktree atual" (desde PR #338, fix #336). Quando `agent sync start` é executado a partir da worktree IDE (`worktrees/ide`), `paths.root` = `worktrees/ide`, então a nova worktree nasce em `worktrees/ide/worktrees/<nome>` — aninhada.

**Impacto**:
- VS Code não enxerga (`.vscode/settings.json` exclui `worktrees/` do explorer)
- `git worktree remove <path canônico>` falha (path errado no registry)
- `.env` da worktree atual não existe → cópia best-effort falha silenciosa
- `provisionNodeModules(repoRoot, wtPath)` cria junction em cascata (worktree→worktree→repo)
- Fallback do exclude (L192) cria path inválido porque `.git` da worktree é arquivo, não diretório

**Decisão canônica violada** — D-02 em `worktree.mjs:175-189`:

> "a descoberta não pode depender do cwd. Rodando de dentro de `.claude/worktrees/<x>`,
> ancorar em `ctx.paths.root` faz os roots resolverem para DENTRO da worktree
> vinculada — o GC devolve `items: []` e o radar fica cego"

`mainWorktreePath(ctx)` e `worktreePath(ctx, name)` já implementam D-02. O provision.mjs é o ÚNICO caller ainda usando `paths.root` onde deveria usar as funções canônicas.

**Callers conhecidos do `provisionWorktree`**:
- `agent/sync/start.mjs:196` — bug ativo
- `github/sync/start.mjs:103` — PROTEGIDO por `resolveStartMode()` + `isMain` (só chama provision quando cwd = main). Mas a proteção é implícita; se alguém remover `isMain`, o bug volta.

**Conflito semântico com PR #338**: o PR #338 mudou `paths.root` de "repo raiz" para "worktree atual" para resolver contaminação da env var `PRISMANAGE_ROOT`. O fix deste issue é **ortogonal** — troca no provision apenas, não reverte o PR #338. Commit message precisa documentar isso explicitamente.

## Especificação

### 1. provision.mjs — trocar `paths.root` por funções canônicas

```javascript
import { agentConfig, mainWorktreePath, worktreePath } from './worktree.mjs';
import path from 'node:path';  // (já existe import de join/...)

// linha 147-148 (SUBSTITUIR):
//   const wtPath = name ? join(paths.root, cfg.worktreesDir, name) : join(paths.root, cfg.worktreesDir, branch);
//   const repoRoot = paths.root;

// POR:
// D-02: worktrees de agente sempre ancoram na raiz principal, independente do cwd.
// Sem isto, rodar `agent sync start` a partir de worktree vinculada cria worktrees
// aninhadas (efeito colateral do PR #338: paths.root passou a significar "worktree
// atual", não "repo raiz").
const mainRoot = mainWorktreePath(ctx);
const wtPath = worktreePath(ctx, name || branch);
const repoRoot = mainRoot;

// Defesa em profundidade: avisar quando CWD ≠ main (usuário não é punido, apenas notificado)
if (path.resolve(paths.root) !== path.resolve(mainRoot)) {
  log?.warn?.(
    `provision: re-ancorando na raiz do repo ` +
    `(CWD=${paths.root} → main=${mainRoot}); sem isto, worktree nasceria aninhada`
  );
}
```

### 2. Downstreams afetados — análise (todos seguros com o fix)

| Linha | Uso | Safe? |
|---|---|---|
| L152 `freshBaseRef(ctx, ..., { cwd: repoRoot })` | git fetch funciona em qualquer worktree | ✅ |
| L155 `git(['worktree', 'add', ...], cwd: repoRoot)` | idem | ✅ |
| L192 fallback `join(repoRoot, '.git', 'worktrees', ...)` | .git da main é diretório (não gitlink) — CORRIGE bug escondido | ✅ |
| L212 `join(repoRoot, '.env')` | .env vem da raiz (intencionado) | ✅ |
| L231 `provisionNodeModules(repoRoot, wtPath)` | junction aponta pra node_modules da raiz (corrige cascata) | ✅ |

### 3. Teste de regressão

Arquivo: `packages/cli/test/provision-from-linked-worktree.test.mjs`

```javascript
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { join, resolve } from 'node:path';
import { provisionWorktree } from '../src/agent/lib/provision.mjs';
import { git, repoOnMaster, makeCtx } from './helpers.mjs';  // molde do RAD-002

test('provision a partir de worktree vinculada cria na raiz, não aninhada', async () => {
  const root = repoOnMaster('prov-linked-');
  const mainCtx = makeCtx({ root });

  // Cria worktree "IDE"
  const idePath = join(root, 'worktrees', 'ide');
  git(['worktree', 'add', '-q', idePath, 'master'], { cwd: root });

  // Provisiona a partir da worktree IDE (cwd != main)
  const ideCtx = makeCtx({ root: idePath });
  const result = await provisionWorktree(ideCtx, {
    name: 'nested-test',
    branch: 'agent/nested-test',
    noSync: true,
    noEnv: true,
    noNodeModules: true,
  });

  // Deve estar na raiz (worktrees/nested-test), não aninhada
  const expected = join(root, 'worktrees', 'nested-test');
  assert.equal(resolve(result.path), resolve(expected));
});

test('provision a partir da main continua funcionando (não-regressão)', async () => {
  // Molde idêntico mas provisionando da main
  // ...
});
```

## Arquivos

**Criar:**
- `packages/cli/test/provision-from-linked-worktree.test.mjs` (teste de regressão)

**Alterar:**
- `packages/cli/src/agent/lib/provision.mjs` (linhas 147-148 + warn + imports)

**NÃO tocar:**
- `packages/cli/src/agent/sync/start.mjs` (caller; não precisa mudar)
- `packages/cli/src/github/sync/start.mjs` (já protegido)
- `packages/cli/src/agent/lib/worktree.mjs` (funções canônicas, intactas)
- Qualquer outro arquivo que usa `paths.root` (77 ocorrências, todas contextos diferentes)

## Critérios de aceite

```gates
# 1. provision usa funções canônicas (não paths.root)
! grep -q "paths.root, cfg.worktreesDir" packages/cli/src/agent/lib/provision.mjs
grep -q "mainWorktreePath(ctx)" packages/cli/src/agent/lib/provision.mjs
grep -q "worktreePath(ctx," packages/cli/src/agent/lib/provision.mjs

# 2. Assert de defesa existe
grep -q "re-ancorando na raiz" packages/cli/src/agent/lib/provision.mjs

# 3. Testes passam
cd packages/cli && node --test test/provision-from-linked-worktree.test.mjs
cd packages/cli && node --test

# 4. TypeScript OK
tsc --noEmit
```

## Perguntas bloqueantes

1. **`mainWorktreePath` usa fallback `listWorktrees(ctx)[0]?.path ?? ctx.paths.root`** — se `listWorktrees` retornar vazio (fora de repo git), fallback = `paths.root`. Isso significa que o assert de defesa nunca dispara fora de repo. É aceitável?
   - **Default:** sim, aceitável (fora de repo, o conceito de "main" não existe)
   - **Se ambíguo:** PARE e comente na issue

2. **Teste do fallback do exclude (L192)** — testar o path happy (`git rev-parse --git-path info/exclude` retorna absoluto) OU forçar o fallback?
   - **Default:** testar apenas o happy path (fallback é best-effort)
   - **Se ambíguo:** PARE e comente na issue

## Dependências

- Nenhuma issue bloqueante. Este é um bug de regressão do PR #338 — standalone.

## Milestone

#23 — master-fixo/f1
