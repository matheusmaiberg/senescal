# Playbook — Issue: Detectar sessão SDK viva vs morta para prune

## Objetivo

Sub-classificar worktrees do Agent SDK (`.claude/worktrees/`) em `alive` (processo Claude rodando) vs `stale` (branch mergeada + sem processo), permitindo que o `agent sync prune` avise sobre worktrees SDK pós-merge e sugira encerramento manual. Hoje tudo em `.claude/worktrees/` é `claude-session` (NUNCA prunável), mesmo quando a sessão morreu há dias.

## Estado atual (parseado)

### `worktrees.mjs` linhas 212-231 (reconcileWorktrees):

```javascript
// Sessão VIVA do Claude Code: worktree real sob .claude/worktrees/ com branch
// fora de agent/* (RAD-007). NUNCA prunável — reportada como intocada.
if (root === 'claude' && !isAgentBranch) {
  const mergedNote = branch && merged.has(branch)
    ? ` — a branch já foi absorvida em "${integrationBranch}"; candidata a encerramento manual (git worktree remove)`
    : '';
  items.push({
    kind: KIND.CLAUDE_SESSION,
    name,
    path: wt.path,
    branch,
    registered: false,
    root,
    reason: branch
      ? `sessão do Claude Code em "${wt.path}" (branch "${branch}") — worktree viva, não é resíduo${mergedNote}`
      : `sessão do Claude Code em "${wt.path}" com HEAD destacado — worktree viva, não é resíduo`,
  });
  continue;
}
```

**Problema:** Mesmo com branch mergeada e sem processo Claude rodando, continua classificado como `CLAUDE_SESSION` (intocado). Resultado: worktrees SDK pós-merge acumulam sem jeito de limpar via prismanage.

### Diagnóstico real (snapshot 2026-08-03):

| Worktree | Branch | Issue | Estado real | Classificação |
|---|---|---|---|---|
| `.claude/worktrees/agent-a3d5...` | feat/issue-375 | #375 CLOSED | lixo | claude-session (intocável!) |
| `.claude/worktrees/agent-a80f...` | refactor/issue-373 | #373 CLOSED | lixo | claude-session (intocável!) |
| `.claude/worktrees/agent-af76...` | feat/issue-374 | #374 CLOSED | lixo | claude-session (intocável!) |

**SDK não deixa rastro:** não há lock/pid/socket files em `.claude/worktrees/<nome>/`. A única forma de detectar sessão viva é procurar o processo Claude com cwd naquela worktree.

## Especificação

### 1. Novo kind `CLAUDE_SESSION_STALE`

```javascript
export const KIND = Object.freeze({
  // ... existing kinds
  CLAUDE_SESSION: 'claude-session',           // sessão viva — NUNCA prunável
  CLAUDE_SESSION_STALE: 'claude-session-stale', // sessão morta + branch mergeada — avisável
});
```

### 2. Helper `isSessionAlive(wtPath)`

Módulo novo `packages/cli/src/agent/lib/process-detect.mjs`:

```javascript
import { execSync } from 'node:child_process';
import path from 'node:path';

/**
 * Detecta se há um processo `claude` (ou `node` rodando claude) com cwd
 * no path especificado. Cross-platform: Windows usa `wmic`, Unix usa `ps`.
 *
 * @param {string} wtPath — path absoluto da worktree
 * @returns {boolean} true se há processo vivo
 */
export function isSessionAlive(wtPath) {
  const normalized = path.resolve(wtPath);
  try {
    if (process.platform === 'win32') {
      const out = execSync(
        `wmic process where "name='claude.exe' or name='node.exe'" get CommandLine /format:list 2>nul`,
        { encoding: 'utf8', timeout: 5000 }
      );
      return out.includes(normalized);
    } else {
      const out = execSync(
        `ps aux 2>/dev/null | grep -E 'claude' | grep '${normalized.replace(/['\s]/g, '\\$&')}' | grep -v grep || true`,
        { encoding: 'utf8', timeout: 5000 }
      );
      return out.trim().length > 0;
    }
  } catch {
    return false; // falha → assume morta (fail-open)
  }
}
```

**Restrição:** este helper é impuro (execSync). Deve morar em módulo separado, testável com mock.

### 3. Mudança em `reconcileWorktrees`

Após classificar como `claude-session`, sub-classificar:

```javascript
if (root === 'claude' && !isAgentBranch) {
  const isMergedBranch = branch && merged.has(branch);
  const sessionAlive = isSessionAlive(wt.path);

  if (isMergedBranch && !sessionAlive) {
    // Sessão morta + branch mergeada → stale (avisável)
    items.push({
      kind: KIND.CLAUDE_SESSION_STALE,
      name,
      path: wt.path,
      branch,
      registered: false,
      root,
      reason: `sessão SDK morta em "${wt.path}" (branch "${branch}" mergeada, sem processo) — encerre com: git worktree remove "${wt.path}"`,
    });
  } else {
    // Sessão viva OU branch não-mergeada → intocável (comportamento atual)
    const notes = [];
    if (isMergedBranch) notes.push(`branch já absorvida em "${integrationBranch}"`);
    if (sessionAlive) notes.push('processo ativo detectado');
    items.push({
      kind: KIND.CLAUDE_SESSION,
      name,
      path: wt.path,
      branch,
      registered: false,
      root,
      reason: `sessão Claude Code em "${wt.path}"${branch ? ` (branch "${branch}")` : ' (HEAD destacado)'}${notes.length ? ` — ${notes.join(', ')}` : ''} — worktree viva, não é resíduo`,
    });
  }
  continue;
}
```

### 4. `prune.mjs` trata `CLAUDE_SESSION_STALE` como avisável

No bloco `warnOnly`:

```javascript
const warnOnly = items.filter(
  (i) => [KIND.ORPHAN_DANGLING_GITLINK, KIND.CLAUDE_SESSION, KIND.CLAUDE_SESSION_STALE].includes(i.kind)
);
```

Output do `--dry-run`:

```
[AVISO — sessão SDK morta] claude-session-stale — /path/to/.claude/worktrees/agent-xxx (branch "feat/issue-N" mergeada, sem processo) — encerre com: git worktree remove "/path/to/.claude/worktrees/agent-xxx"
```

### 5. `listSessions` (worktree.mjs) — sem mudança

A função de radar já enumera sessões SDK como `source: 'claude-code'`. Não precisa mudar.

## Arquivos

**Criar:**
- `packages/cli/src/agent/lib/process-detect.mjs` — helper `isSessionAlive`
- `packages/cli/test/process-detect.test.mjs` — testes (com mock de execSync)

**Alterar:**
- `packages/cli/src/agent/lib/worktrees.mjs` — novo kind + sub-classificação
- `packages/cli/src/agent/sync/prune.mjs` — incluir stale no warnOnly
- `packages/cli/test/worktrees.test.mjs` — testes de alive vs stale

**NÃO tocar:**
- `packages/cli/src/agent/lib/worktree.mjs`
- `.claude/worktrees/`

## Critérios de aceite

```gates
# 1. Tipos
cd packages/cli && pnpm exec tsc --noEmit

# 2. Testes novos
cd packages/cli && node --test test/process-detect.test.mjs
cd packages/cli && node --test test/worktrees.test.mjs

# 3. Suite completa
cd packages/cli && node --test

# 4. Smoke
prismanage agent sync prune --dry-run
# Esperado: worktrees SDK com branch mergeada → claude-session-stale
# Esperado: worktrees SDK com processo → claude-session (intocável)
```

### Critérios qualitativos:

- [ ] `CLAUDE_SESSION_STALE` é kind distinto
- [ ] Detecção cross-platform (Windows `wmic`, Unix `ps`)
- [ ] Falha na detecção → assume morta (fail-open)
- [ ] `prune --dry-run` mostra hint claro
- [ ] `prune` sem `--dry-run` NÃO remove stale automaticamente (só avisa)
- [ ] Worktree com processo vivo continua NUNCA prunável
- [ ] Worktree com branch não-mergeada continua NUNCA prunável

## Perguntas bloqueantes

Nenhuma — todas decididas:

1. **Nunca remover automaticamente?** → Correto. Stale é avisável, não removível.
2. **E se o `wmic` falhar?** → Fail-open: assume morta.
3. **Por que não remover automático?** → Pode ter trabalho não-commitado.

## Milestone

#23 — master-fixo/f1

## Depende de

#375 — Prune recursivo (mergeado)
