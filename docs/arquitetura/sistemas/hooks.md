# Sistema de Hooks

> **Pergunta canônica:** "Como hooks são registrados, disparados e como o
> fail-open funciona?"
>
> Hooks do prismanage são scripts `.mjs` que o Claude Code executa em eventos
> específicos da sessão (SessionStart, PreToolUse, PostToolUse, SessionEnd).
> Eles são provisionados pelo CLI a partir de templates versionados e seguem a
> invariante **fail-open**: um hook com bug nunca pode bloquear trabalho
> legítimo — só nega quando há sinais explícitos de violação.
>
> **Replicação:** as seções `[MOLDE]` são reutilizáveis por outros repos que
> adotarem a convenção. As `[ESPECÍFICO]` descrevem o prismanage — outros
> repos as reescrevem com os próprios hooks/caminhos.

---

## 1. O que é `[MOLDE]`

Um **hook** é um script Node ESM (`.mjs`) registrado no `settings.json` do
Claude Code e disparado automaticamente pelo harness em eventos do ciclo de
vida da sessão. O script lê um payload JSON via stdin, toma uma decisão pura,
e pode:

- **Bloquear** uma ferramenta (PreToolUse → `permissionDecision: 'deny'`)
- **Injetar contexto** (SessionStart/PostToolUse → `additionalContext`)
- **Registrar efeitos colaterais** (log, cleanup de sessão)

O valor do sistema está em tornar **determinísticas** proteções que, de outro
modo, dependeriam do modelo "lembrar" a regra a cada turno. Um hook não
"pede" — ele **bloqueia** via harness. A decisão é auditable, reproduzível e
independente do contexto da conversa.

---

## 2. Registry de hooks `[MOLDE]`

Dois diretórios, cada um com dono claro:

| Diretório | Dono | Versionado? | Função |
|---|---|---|---|
| `packages/cli/templates/claude/hooks/` | Templates do CLI | Sim (git) | Fonte canônica dos hooks |
| `.claude/hooks/` | Projeto provisionado | Não (gitignored parcialmente) | Cópia ativa que o harness executa |

### Como a instalação funciona

O comando `prismanage setup run claude` (plugin em
`packages/cli/src/setup/run/claude.mjs`):

1. **Copia** cada `.mjs` de `templates/claude/hooks/` para `.claude/hooks/`,
   substituindo tokens `{{REPO}}`, `{{OWNER}}`, `{{REPO_NAME}}`,
   `{{PRISMANAGE_VERSION}}`.
2. **Mergeia** o fragmento `templates/claude/settings.snippet.json` no
   `.claude/settings.json` do projeto — só adiciona blocos cujo `command`
   ainda não exista naquele evento (idempotente, sem clobberar hooks
   existentes).
3. **Avisa** se o `prismanage` não está no PATH (hooks invocam o CLI via
   `spawnSync` com `shell: true` — sem isso, rodam mudos em fail-open).

Com `--overwrite`, força a substituição de hooks já instalados (útil após
atualização do CLI). Sem `--overwrite`, arquivos existentes são preservados.

---

## 3. Eventos suportados `[MOLDE]`

O Claude Code dispara hooks em quatro eventos. Cada entrada no
`settings.snippet.json` tem `matcher` (quando dispara) e `command` (o que
roda):

| Evento | Matcher | Quando dispara | Efeito típico |
|---|---|---|---|
| `SessionStart` | (nenhum) | Abertura de sessão, `/clear`, `/compact` | Injeta contexto (identidade, estado, inbox) |
| `PreToolUse` | `Bash` | Antes de toda execução do Bash tool | Bloqueia comandos arriscados |
| `PostToolUse` | `Bash` | Depois de toda execução do Bash tool | Injeta hints (ex.: fronteira de contexto) |
| `SessionEnd` | (nenhum) | Fim real da sessão (`/clear`, logout, fechar) | Limpa registro de identidade |

**Timeout**: cada hook tem `timeout` em segundos no snippet (10–25s). Se
exceder, o harness mata o processo e segue (fail-open por timeout).

---

## 4. Fail-open `[MOLDE]`

**Invariante:** um hook com bug nunca bloqueia trabalho legítimo. Toda decisão
de bloqueio exige **sinais explícitos** de violação; qualquer erro no caminho
de decisão degrada para "permite" silencioso.

### Como garantir

Todo hook segue este protocolo:

```javascript
function main() {
  try {
    const input = JSON.parse(fs.readFileSync(0, 'utf8'));
    // ... decisão ...
    if (violacao) deny(reason);
  } catch {
    // fail-open: bug no guard nunca bloqueia trabalho legítimo.
  }
  process.exit(0);
}
```

Regras:

1. **`try/catch` externo** engole qualquer erro — `exit(0)` sempre.
2. **`deny()` só com sinais explícitos** — árvore suja + comando risky,
   persona errada + comando sensível, manager proibido. Nunca heurística.
3. **Timeout do harness** — se o hook trava, o Claude Code segue (fail-open
   por timeout).
4. **Degrade gracioso de spawns** — `prismanage agent check session --json`
   falhou? `null` → permite. Sem fetch, sem bloqueio.

Exceção: `session-guard` avisa 1x na sessão quando o próprio `prismanage` não
está no PATH (senão vira "hook fantasma" — carregado, nunca falha, nunca
avisa). Mesmo assim, não bloqueia.

---

## 5. Hooks canônicos `[ESPECÍFICO — prismanage]`

Tabela de todos os hooks provisionados:

| Hook | Evento | Matcher | Responsabilidade |
|---|---|---|---|
| `session-guard.mjs` | SessionStart | — | Anti-colisão multi-sessão + identidade (persona) + inbox do mailbox + scopes do `gh` |
| `session-rehydrate.mjs` | SessionStart | — | Re-injeta estado após `/clear`/`/compact` (branch, roster, fila global) + anuncia recursos novos em `.claude/` |
| `pretool-guard.mjs` | PreToolUse | Bash | 3 gates: persona em comandos sensíveis, árvore suja + sync, iniciar trabalho em branch protegida |
| `pretool-prismanage-lock.mjs` | PreToolUse | Bash | Trava 5 verbos cru (`pr create`, `pr merge`, `issue create`, `push`, `worktree add`) + log determinístico em `.prismanage/git-gh-cru.log` |
| `pretool-package-manager.mjs` | PreToolUse | Bash | Bloqueia npm/yarn/bun/npx (repo usa pnpm); exceções: `-g`, `publish`, `npm view` |
| `posttool-clear-hint.mjs` | PostToolUse | Bash | Após `sync done` bem-sucedido, sugere `/clear` (fronteira de contexto) |
| `stop-guard.mjs` | SessionEnd | — | Remove sessão do registry de personas (libera para round-robin) |

**Lib interna** (compartilhada entre hooks):

| Arquivo | Responsabilidade |
|---|---|
| `hooks/lib/command-verbs.mjs` | Tokenizador ciente de aspas/heredoc; `parseCommand()`, `maskQuotes()`, `commandSegments()`, `invokesPrismanage()`, `observesRawGitGh()` |
| `hooks/lib/sensitive-commands.mjs` | Tabela comando-sensível × persona-exigida; `decideSensitiveCommand()` |

---

## 6. Detalhes dos principais `[ESPECÍFICO — prismanage]`

### 6.1 `session-guard.mjs` (SessionStart)

Roda **uma vez por sessão**. Responsabilidades:

1. **Identidade** — registra a sessão no registry de personas
   (`.prismanage/sessions.json`, round-robin sobre `agents.personas` do
   config), injeta a persona no contexto e seta o título da tab via escape
   OSC 0.
2. **Inbox** — lê o mailbox do spoke (`.prismanage/agent-comms/<role>-inbox.md`)
   e injeta mensagens pendentes (últimas 5) no contexto.
3. **Anti-colisão** — chama `prismanage agent check session --json` **com
   fetch** (a verificação cara cabe aqui, fora do hot-path por-comando) e
   avisa se o dir principal está em risco.
4. **Scopes do gh** — detecta escopos faltando no token e avisa.

```javascript
// Exemplo: registro de identidade (trecho real)
const identity = registerIdentity(String(input.session_id || ''), String(input.cwd || ''));
if (identity && identity.persona) {
  const p = identity.persona;
  setTerminalTitle(p.name + ' (' + provider + ')');
  process.stdout.write(
    '🪪 [prismanage] Identidade desta sessão: ' + p.name +
    ' (role ' + p.role + ', provider ' + provider + ').\n'
  );
  injectMailbox(p.role);
}
```

**Contraparte de saída**: `stop-guard.mjs` (SessionEnd) remove a sessão e
libera a persona.

### 6.2 `pretool-guard.mjs` (PreToolUse)

Três gates independentes, em ordem:

**Gate 0 — Persona em comandos sensíveis** (TG-05, AC-023..026):
bloqueia `prismanage github sync done`, `agent sync finish/merge`, `gh pr merge`
quando a persona da sessão ≠ `orquestrador`. Resolve via registry local (sem
rede). Fail-open: persona desconhecida → permite.

```javascript
const hit = decideSensitiveCommand(cmd);
if (hit) {
  const persona = resolveSessionPersona(String(input.session_id || ''));
  if (persona && persona !== hit.requiredPersona) {
    deny(`prismanage: ação '${hit.command}' só para persona '${hit.requiredPersona}'. ...`);
  }
}
```

**Gate 1 — Árvore suja + sync/reescrita**: bloqueia `git stash/pull/merge/rebase/
checkout/switch/reset --hard` quando o dir principal está SUJO. Sinais:
`res.signals.dirty === true` e `res.signals.isMain === true`.

**Gate 2 — Iniciar trabalho isolado**: bloqueia `git checkout -b`, `switch -c`,
`git commit` no dir principal quando ele está em branch protegida, atrás da
integração, ou não detached no topo. Redireciona para `prismanage agent sync
start`.

**Precisão (#163):** usa o tokenizador compartilhado (`parseCommand()`).
Literais em mensagem de commit nunca viram verbo (aspas mascaradas). Regra
do alvo `-C`: `git -C <path>` cujo alvo resolve FORA do cwd é ignorado
(operação age noutra árvore, cujo dono é outro agente).

### 6.3 `pretool-prismanage-lock.mjs` (PreToolUse)

Trava 5 verbos crus de publicação e redireciona para o prismanage:

| Verbo cru | Redirecionamento |
|---|---|
| `gh pr create` | `prismanage github sync pr <substring>` |
| `gh pr merge` | `prismanage github sync done` |
| `gh issue create` | `prismanage github make issue …` |
| `git push` | `prismanage github sync push` |
| `git worktree add` | `prismanage agent sync start <issue>` |

Cobre também `gh api` (REST e GraphQL) que atinge os mesmos endpoints
(mutations `createPullRequest`, `mergePullRequest`, `createIssue`).

**Log determinístico (#189):** todo git/gh cru observado (bloqueado ou
permitido) é appendado em `.prismanage/git-gh-cru.log` — formato
`<ts> | <blocked|allowed> | <comando>`. Isolado do deny/allow (erro no log
nunca vira decisão).

```javascript
// Trecho real: log best-effort isolado da decisão
logCruObservation(cmd, !!hit);  // ← nunca lança, nunca altera o hit
if (!hit) process.exit(0);
```

---

## 7. Lib interna `[ESPECÍFICO — prismanage]`

### 7.1 `hooks/lib/command-verbs.mjs`

Tokenizador compartilhado entre todos os hooks. Resolve o problema de falsos
positivos: literal entre aspas (`git commit -m "gh pr merge"`) nunca dispara
porque aspas são mascaradas ANTES de segmentar.

**Funções principais:**

| Função | Entrada | Saída |
|---|---|---|
| `maskQuotes(cmd)` | string cru | string com conteúdo entre aspas substituído por espaços (preserva índices) |
| `commandSegments(cmd)` | string cru | `string[]` — segmentos divididos por `;`, `|`, `&`, `()`, newline |
| `parseCommand(cmd)` | string cru | `{ cmd, sub, gitDirTarget, words, raw }[]` |
| `invokesPrismanage(cmd)` | string cru | `boolean` — detecta `prismanage`, `node …/prismanage.mjs`, `pnpm exec/dlx prismanage` |
| `observesRawGitGh(cmd)` | string cru | `boolean` — detecta `git` ou `gh` real (fora de aspas) |
| `isPrismanageInvocation(cmd, req, opts)` | string + args | `boolean` — detecta `prismanage <args>` real (sem `--help`/`--dry-run`) |

**Heredocs:** `heredocSpans(cmd)` detecta `<<EOF`, `<<-EOF`, `<<'EOF'`,
`<<"EOF"`, `<<\EOF` e mascara o corpo (heredocs empilhados suportados).
Sem fechamento → mascara até o fim (conservador).

**Regra do alvo `-C`:** `segmentVerb()` captura `gitDirTarget` de `-C <path>`
e `--git-dir=<path>`. O `pretool-guard` usa isso para ignorar gates quando o
alvo resolve fora do cwd (operação em outra árvore).

### 7.2 `hooks/lib/sensitive-commands.mjs`

Tabela canônica de comandos sensíveis × persona-exigida:

```javascript
export const RULES_PERSONA = {
  githubSyncDone:  { command: 'prismanage github sync done',  requiredPersona: 'orquestrador' },
  agentSyncFinish: { command: 'prismanage agent sync finish', requiredPersona: 'orquestrador' },
  agentSyncMerge:  { command: 'prismanage agent sync merge',  requiredPersona: 'orquestrador' },
  ghPrMerge:       { command: 'gh pr merge',                  requiredPersona: 'orquestrador' },
};
```

`decideSensitiveCommand(cmd)` devolve a regra casada ou `null`. Usa o
tokenizador compartilhado — literais entre aspas nunca disparam. Para
`gh pr merge`, detecta por **adjacência** nos `words` (não posição fixa),
cobrindo flags globais antes do subcomando (`gh -R owner/repo pr merge`).

**Bypasses conhecidos e aceitos:** `sh -c "…"`, `eval …`, prefixo de env
(`FOO=1 prismanage …`), `command prismanage`, caminho absoluto do binário.
Todos derivam da decisão de design do tokenizador ("não reinventamos um
shell completo"). O guard bloqueia o caminho óbvio; a autoridade real é o
review + registry auditável.

---

## 8. Relação com plugins `when:` `[MOLDE]`

Hooks e plugins `when:` são coisas diferentes, embora ambos sejam gatilhos:

| | Hooks do Claude Code | Plugins `when:` do prismanage |
|---|---|---|
| **Quem dispara** | Harness do Claude Code (eventos de sessão) | CLI `prismanage` (comandos manuais ou automáticos) |
| **Onde vivem** | `.claude/hooks/` (provisionados) | `src/<domain>/<action>/<subcommand>.mjs` |
| **Formato** | Script `.mjs` isolado (zero deps) | Plugin com `export default { run(ctx) }` |
| **Gatilhos** | `SessionStart`, `PreToolUse`, `PostToolUse`, `SessionEnd` | `['manual']`, `['pre-commit']`, `['pre-push']`, `['post-build']` |
| **Efeito** | Bloqueio/injeção de contexto no harness | Check/validation no pipeline do CLI |

**Integração:** hooks podem **invocar** plugins `when:` via `prismanage`.
Exemplo: `session-guard.mjs` chama `prismanage agent check session --json`,
que por sua vez roda plugins internos. O plugin é read-only; o hook decide
bloquear ou não.

**Gatilhos automáticos:** plugins com `when: ['pre-commit']`, `when: ['pre-push']`
ou `when: ['post-build']` são executados pelos **git hooks** (`.git/hooks/`),
não pelo Claude Code. São camadas independentes: git hooks → plugins prismanage;
Claude Code → hooks `.claude/hooks/`.

---

## 9. Como adicionar um hook novo `[MOLDE]`

Passo a passo para adicionar um hook ao sistema:

### 9.1 Crie o template

Crie o arquivo em `packages/cli/templates/claude/hooks/<nome>.mjs`:

```javascript
#!/usr/bin/env node
/**
 * <nome>.mjs — Hook <Evento> (matcher: <Matcher>).
 *
 * Responsabilidade: ...
 * Fail-open: qualquer erro -> exit 0 silencioso.
 */

import fs from 'node:fs';
import { pathToFileURL } from 'node:url';

function main() {
  try {
    const raw = fs.readFileSync(0, 'utf8');
    const input = raw ? JSON.parse(raw) : {};
    if (input.tool_name !== 'Bash') process.exit(0);

    const cmd = String(input.tool_input?.command || '');
    // ... decisão pura ...
    if (violacao) {
      process.stdout.write(JSON.stringify({
        hookSpecificOutput: {
          hookEventName: 'PreToolUse',  // ou SessionStart/PostToolUse/SessionEnd
          permissionDecision: 'deny',
          permissionDecisionReason: 'motivo',
        },
      }));
    }
  } catch {
    // fail-open
  }
  process.exit(0);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main();
}
```

**Regras do template:**

1. **Zero deps externas** — hooks rodam sem `node_modules`. Use só Node
   built-ins (`fs`, `path`, `child_process`, `url`).
2. **Lib compartilhada** — se precisa tokenizar, importe de `./lib/command-verbs.mjs`.
3. **Faça funções puras exportáveis** — facilita testes unitários. O bloco
   `if (isMain)` garante que o import não rode side-effects.
4. **Fail-open** — `try/catch` externo + `exit(0)` sempre.

### 9.2 Registre no snippet

Edite `packages/cli/templates/claude/settings.snippet.json`:

```json
{
  "hooks": {
    "PreToolUse": [
      {
        "matcher": "Bash",
        "hooks": [
          {
            "type": "command",
            "command": "node \"${CLAUDE_PROJECT_DIR}/.claude/hooks/<nome>.mjs\"",
            "timeout": 10
          }
        ]
      }
    ]
  }
}
```

### 9.3 Re-provisione

Rode `prismanage setup run claude --overwrite` para copiar o hook novo e
mergeiar o snippet no `settings.json` dos projetos que usam o prismanage.

### 9.4 Teste

Crie `packages/cli/test/<nome>.test.mjs` importando as funções puras:

```javascript
import { decide } from '../templates/claude/hooks/<nome>.mjs';

assert.deepStrictEqual(decide('comando-permitido'), null);
assert.deepStrictEqual(decide('comando-bloqueado'), { use: '...' });
```

Rode com `node --test packages/cli/test/<nome>.test.mjs`.

### 9.5 Customização para multi-projetos `[MOLDE]`

O sistema de hooks suporta customização por projeto consumidor sem fork do
template. Dois mecanismos:

**1. Overrides via `.prismanage/hooks-overrides.json` (gitignored)**

O `config-loader.mjs` carrega overrides de `.prismanage/hooks-overrides.json`
(não commitado) se existir. Este arquivo tem prioridade sobre `config.json`
provisionado. Use para:

- Desabilitar rules que não fazem sentido (ex.: `issue-state-check` em projeto
  sem GitHub)
- Mudar prioridades (ex.: dar prioridade maior a uma rule específica do projeto)
- Ajustar parâmetros (ex.: lista de branches protegidas)

Exemplo:

```json
// .prismanage/hooks-overrides.json (não commitado)
{
  "rules": {
    "issue-state-check": { "enabled": false },
    "protected-branch": { "branches": ["main", "production"] },
    "prismanage-lock": { "priority": 150 }
  }
}
```

**2. Rules customizadas via `.claude/hooks/rules-custom/`**

O runner carrega rules de múltiplos diretórios, em ordem:

1. `.claude/hooks/rules-custom/` (prioridade alta, customizações do projeto)
2. `.claude/hooks/rules/` (padrão, provisionado)

Se uma rule com o mesmo `meta.name` existe em ambos, a de `rules-custom/`
sobrescreve a de `rules/`. Se `rules-custom/` não existe, ignora silenciosamente
(fail-open).

Use `rules-custom/` para rules específicas do projeto que não devem ser
sobrescritas no próximo `prismanage setup run claude --overwrite`. Exemplos:

- Validar padrões de branch específicos do projeto
- Bloquear comandos específicos do domínio (ex.: `rm -rf /data`)
- Injetar contexto adicional (ex.: variáveis de ambiente do projeto)

**Importante**: `rules-custom/` não é provisionado pelo `prismanage setup run claude`
— é responsabilidade do projeto consumidor criar e manter.

### 9.6 Como criar uma rule customizada `[MOLDE]`

Uma rule é um arquivo `.mjs` que exporta `meta`, `matches()` e `execute()`.
Contrato completo:

```javascript
// .claude/hooks/rules-custom/minha-rule.mjs

/**
 * meta: metadados da rule
 * - name: nome único (usado no config.json para habilitar/desabilitar/mudar prioridade)
 * - events: lista de eventos que a rule escuta (PreToolUse, PostToolUse, SessionStart, SessionEnd)
 * - priority: prioridade (maior = roda primeiro). Convenção:
 *   - 200+: autoridade (bloqueios críticos)
 *   - 100-199: fluxo (redirecionamentos)
 *   - 70-99: estado (contexto de sessão)
 *   - 30-69: hints (sugestões)
 *   - 1-29: setup (inicialização)
 * - outputMode: 'first-match' (default, PreToolUse/PostToolUse) ou 'combine' (SessionStart/SessionEnd)
 */
export const meta = {
  name: 'minha-rule',
  events: ['PreToolUse'],
  priority: 100,
  outputMode: 'first-match',
};

/**
 * matches: decide se a rule deve rodar para este input.
 * @param {object} input — payload do Claude Code (tool_name, tool_input, etc.)
 * @param {object} ctx — contexto (config, cwd, rule)
 * @returns {boolean} — true se a rule deve rodar
 */
export function matches(input, ctx) {
  if (input.tool_name !== 'Bash') return false;
  const cmd = String(input.tool_input?.command || '');
  return cmd.includes('meu-comando');
}

/**
 * execute: produz o output JSON (deny, hint, additionalContext, etc.)
 * @param {object} input — payload do Claude Code
 * @param {object} ctx — contexto (config, cwd, rule)
 * @returns {object|null} — output JSON para stdout, ou null para permitir
 */
export function execute(input, ctx) {
  const cmd = String(input.tool_input?.command || '');

  // Lógica de decisão
  if (cmd.includes('--force')) {
    return deny('meu-hook: --force não é permitido neste projeto');
  }

  return null; // permite
}
```

**Exemplo completo**: rule que bloqueia `git push --force` em branches específicas:

```javascript
// .claude/hooks/rules-custom/no-force-push.mjs
import { parseCommand } from '../conditions/command-matches.mjs';
import { deny } from '../actions/deny.mjs';

export const meta = {
  name: 'no-force-push',
  events: ['PreToolUse'],
  priority: 170, // alta — segurança
};

export function matches(input) {
  if (input.tool_name !== 'Bash') return false;
  const cmd = String(input.tool_input?.command || '');
  return cmd.includes('git push') && cmd.includes('--force');
}

export function execute(input, { cwd }) {
  // Verifica branch atual (exemplo simplificado)
  const branch = /* ... lógica para obter branch ... */;
  const protectedBranches = ['main', 'production', 'release/*'];

  if (protectedBranches.some(b => branch === b || branch.startsWith(b.replace('*', '')))) {
    return deny(`no-force-push: --force não é permitido em ${branch}`);
  }

  return null; // permite em outras branches
}
```

**Fail-open**: qualquer erro em `matches()` ou `execute()` é engolido pelo runner
(try/catch). Se a rule quebrar, o hook permite (não bloqueia). Isso é intencional:
melhor permitir do que travar o projeto inteiro.

**Output modes**:

- `first-match` (default): primeira rule que produz output NON-NULL ganha.
  PreToolUse/PostToolUse usam esse modo (deny prioritário).
- `combine`: todas as rules que produzem output são combinadas.
  SessionStart/SessionEnd usam esse modo (múltiplas rules podem produzir hints).

---

## 10. Como isso se replica `[MOLDE]`

Para adaptar o sistema de hooks a outro repositório:

1. **Crie `templates/claude/hooks/`** com os hooks específicos do seu repo.
   Siga o protocolo: stdin JSON, decisão pura, `exit(0)` sempre.
2. **Crie `templates/claude/settings.snippet.json`** registrando os hooks
   nos eventos apropriados.
3. **Implemente o plugin de provisionamento** (equivalente a
   `setup/run/claude.mjs`) — copia templates, mergeia snippet, substitui
   tokens.
4. **Mantenha fail-open** como invariante — hooks nunca bloqueiam por bug
   próprio.
5. **Use lib compartilhada** se precisar tokenizar comandos shell (aspas,
   heredocs, separadores). Não reimplemente regex sobre o comando cru.

**Fonte canônica do prismanage:**
- Templates: `packages/cli/templates/claude/hooks/`
- Snippet: `packages/cli/templates/claude/settings.snippet.json`
- Provisionamento: `packages/cli/src/setup/run/claude.mjs`
- Lib interna: `packages/cli/templates/claude/hooks/lib/`

---

## Notas de replicação

Para adaptar este documento a outro repositório:

1. **Substitua os hooks específicos** na seção 5 (tabela) e seção 6 (detalhes)
   pelos hooks do seu repo.
2. **Mantenha a estrutura** das seções `[MOLDE]` — elas descrevem o padrão
   reutilizável (registry, eventos, fail-open, como adicionar).
3. **A seção 7 (lib interna) é específica** — se você reimplementar o
   tokenizador, documente as funções aqui.
4. **A seção 8 (relação com plugins `when:`)** vale para qualquer repo que
   tenha ambos os mecanismos (hooks do harness + plugins do CLI).
