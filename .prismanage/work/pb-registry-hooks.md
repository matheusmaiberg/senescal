> **Playbook de implementação** — contrato entre planner → implementador → revisor.
> Inventário completo de desvios do registry consolidado + Fatia 1 (identidade dos hooks).

## Objetivo

Os hooks de identidade (`session-identity`, `persona-guard`) ainda resolvem persona pelo caminho **legado** (`.prismanage/sessions.json` via `agent sync session`), enquanto o **registry consolidado** (`.prismanage/registry/`, spec `registry-phases`, #436/#442) já tem o dado correto. Esta issue:

1. **Registra o inventário** de todos os consumidores que ainda não usam o registry unificado e desacoplado (grep 2026-08-06 — seção Estado atual).
2. **Implementa a Fatia 1**: os 3 hooks de identidade passam a ler o registry consolidado (read-first), mantendo o caminho legado como fallback (compatibilidade 60 dias, decisão D-04 da spec).

Resultado observável: SessionStart reconhece a persona da sessão direto do registry (hoje falha silenciosamente — ver evidência abaixo), sem spawn do CLI.

## Estado atual

### O que já usa o registry (correto)

- `.prismanage/registry/` — 4 JSON versionados: `sessions.json` (fase por cwd), `worktrees.json`, `agents.json` (agents por cwd + campo `personas` completo com as 7 personas), `milestones.json`.
- `packages/cli/src/agent/lib/phase-registry.mjs` — adapter de persistência (sessions + worktrees, enum PHASES, `getCurrentSessionId`, `suggestNextCommand`).
- Consumidores conformes: 13 plugins `src/agent/phase/*.mjs` e `src/agent/sync/ide-workspace-file.mjs:30` (`readWorktrees`).

### Inventário de desvios (grep 2026-08-06)

**A. Hooks lendo estado legado** ← FOCO DESTA ISSUE (Fatia 1):

1. `.claude/hooks/conditions/session-identity.mjs:26` — `resolveSessionPersona()` dá spawn em `prismanage agent sync session list --json` (registry legado); linha 46, `registerIdentity()` dá spawn em `agent sync session register`.
2. `.claude/hooks/rules/session-identity.mjs:78-99` — SessionStart usa `registerIdentity`; mensagem final diz "Registry: .prismanage/sessions.json".
3. `.claude/hooks/rules/persona-guard.mjs:68` — gate de autoridade PreToolUse usa `resolveSessionPersona(sessionId)` (só legado).

**Evidência de falha ao vivo (2026-08-06):** sessão iniciada no dir principal recebeu "⚠️ Persona desconhecida — sem entrada livre no registry (.prismanage/sessions.json)" embora `.prismanage/registry/agents.json` contenha, para exatamente este cwd:

```json
{
  "persona": "orquestrador",
  "personaName": "Otto Rios",
  "provider": "anthropic",
  "status": "active"
}
```

e o campo `personas` do mesmo arquivo tenha o objeto completo:

```json
"orquestrador": {
  "name": "Otto Rios",
  "title": "Orquestração",
  "voice": "sereno e diretivo; coordena sem microgerenciar",
  "email": "otto.rios@agents.prismanage.ai"
}
```

Enquanto isso `.prismanage/sessions.json` (legado) está `{ "sessions": [] }` e `prismanage agent sync session list --json` responde "Nenhuma sessão ativa no registry" — o caminho legado está efetivamente morto nesta máquina e o SessionStart não reconhece ninguém.

**B. CLI ainda lendo estado legado** (fora desta issue — follow-ups):

4. `packages/cli/src/github/check/context.mjs:36,429` — `getAgentState(...)?.active_issue` via `state.mjs` (`.prismanage/agents-state.json`); alimenta o `github check context`.
5. `packages/cli/src/github/lib/issue-switch.mjs:30` — `getAgentState`/`upsertAgentState` via `state.mjs`.
6. `packages/cli/src/agent/lib/resolver.mjs:29,34` — `readState` (state.mjs) + `resolvePersonasSource` (`#lib/agents-registry`); base do `agent check list/status/persona` e do radar de colisão.
7. `packages/cli/src/github/lib/github.mjs:235` — `resolvePersonasSource` de `#lib/agents-registry`.
8. `packages/cli/src/agent/check/session.mjs:29` e `packages/cli/src/agent/sync/session.mjs:23` — `createSessionRegistry` do `session-registry.mjs` legado.

**C. Registry incompleto / sem consumidor** (fora desta issue — follow-ups):

9. `phase-registry.mjs` não tem accessors dos domínios **agents** nem **milestones** — `registry/agents.json` e `registry/milestones.json` não têm leitor/escritor no código (só o `scripts/migrate-registry.mjs` escreveu, uma vez).
10. `writeWorktrees()` (phase-registry.mjs:238) tem **zero chamadores** — `registry/worktrees.json` congela pós-migração (ainda diz branch `docs/spec-registry-phases`).
11. `registry-helper.mjs` tem **zero consumidores** — foi criado como "interface pública para hooks" (diz o próprio docstring) mas nenhum hook adotou.

**Risco de ancoragem (registrar, não mexer agora):** `phase-registry.mjs:18-20` ancora `REGISTRY_DIR` no `__dirname` do CLI (4 níveis acima); `state.mjs`/`session-registry.mjs` ancoram na worktree principal via git. Equivalentes hoje (CLI global é link do repo), divergem se o CLI for instalado do npm.

## Especificação

**Fatia 1 — persona no registry com fallback legado. Só leitura; nenhum write-path muda.**

### 1. `.claude/hooks/conditions/session-identity.mjs`

Adicionar (fail-open absoluto — qualquer erro → `null`, nunca throw):

```js
import fs from 'node:fs';
import nodePath from 'node:path';
import { mainWorktreePath } from './git-state.mjs';

/** Mesma regra de chave de phase-registry.getCurrentSessionId (DRY conceitual). */
export function normalizeCwdKey(cwd) {
  return String(cwd || '').replace(/\\/g, '/').toLowerCase();
}

/**
 * Resolve a persona da sessão pelo registry consolidado
 * (<mainWorktree>/.prismanage/registry/agents.json). Fail-open → null.
 * @param {string} cwd
 * @returns {{ role: string, personaName: string|null, provider: string|null, personaObj: object|null }|null}
 */
export function resolvePersonaFromRegistry(cwd) {
  const main = mainWorktreePath();
  if (!main || !cwd) return null;
  try {
    const file = nodePath.join(main, '.prismanage', 'registry', 'agents.json');
    const data = JSON.parse(fs.readFileSync(file, 'utf8'));
    const entry = data.agents?.[normalizeCwdKey(cwd)];
    if (!entry || !entry.persona) return null;
    return {
      role: entry.persona,
      personaName: entry.personaName ?? null,
      provider: entry.provider ?? null,
      personaObj: data.personas?.[entry.persona] ?? null,
    };
  } catch {
    return null;
  }
}
```

Mudar a assinatura de `resolveSessionPersona(sessionId, cwd = null)`:

- Se `cwd` e `resolvePersonaFromRegistry(cwd)` retornar entrada → retorna `entry.role` (sem spawn).
- Senão → caminho legado atual intacto (spawnSync `agent sync session list`, inalterado).

Não mexer em `SESSION_ID_RE`, `registerIdentity`, `removeSession`, `isPrismanageAvailable`.

### 2. `.claude/hooks/rules/persona-guard.mjs`

Linha 68 — passar o cwd:

```js
const persona = resolveSessionPersona(sessionId, String(input.cwd || ''));
```

Nada mais muda (fail-open e deny permanecem idênticos).

### 3. `.claude/hooks/rules/session-identity.mjs`

No `execute(input)`, **antes** de `registerIdentity`:

```js
const cwd = String(input.cwd || '');
const reg = resolvePersonaFromRegistry(cwd);
if (reg && reg.personaObj) {
  const p = { ...reg.personaObj, role: reg.role };
  const provider = reg.provider || 'unknown';
  setTerminalTitle(p.name + ' (' + provider + ')');
  let message =
    '🪪 [prismanage] Identidade desta sessão: ' + p.name +
    (p.title ? ' — ' + p.title : '') +
    ' (role ' + p.role + ', provider ' + provider + ').\n' +
    'Assine como ' + p.name + '. Registry: .prismanage/registry/agents.json.\n';
  const inbox = readMailbox(p.role);
  if (inbox) message += inbox + '\n';
  return hint(message, 'SessionStart');
}
```

- Registry com entrada mas `personas[role]` ausente (`personaObj` null) → tratar como miss e seguir o caminho legado atual (sem mudança).
- Hint de "Persona desconhecida": atualizar o texto para referenciar os dois arquivos: `...sem entrada no registry consolidado (.prismanage/registry/agents.json) nem no legado (.prismanage/sessions.json)...` — mantendo o restante do texto.
- Importar `resolvePersonaFromRegistry` de `../conditions/session-identity.mjs`.

### Princípios de arquitetura aplicados

- Hooks continuam **self-contained**: leitura direta do JSON, zero import de `packages/cli` (padrão atual dos hooks).
- Funções puras, sem classe nova; fail-open em toda leitura.
- DRY: normalização da chave em UMA função exportada (`normalizeCwdKey`), reusada se necessário.
- Fallback legado preservado (D-04 — 60 dias de compatibilidade antes de deprecar).

## Arquivos

**alterar:**
- `.claude/hooks/conditions/session-identity.mjs`
- `.claude/hooks/rules/persona-guard.mjs`
- `.claude/hooks/rules/session-identity.mjs`

**NÃO tocar:**
- `packages/cli/src/**` inteiro (itens B4–B8 e C9–C11 são follow-ups; nenhum adapter do registry muda agora)
- `packages/cli/scripts/migrate-registry.mjs`
- todos os outros hooks (`.claude/hooks/engine/**`, `actions/**`, `lib/**`, demais rules)
- `.prismanage/**` (estado local)

## Critérios de aceite

1. `node --check` passa nos 3 arquivos alterados (bloco gates abaixo).
2. Suíte do CLI segue verde: `cd packages/cli && node --test`.
3. Exercício real (orquestrador roda, fora do gates — depende do estado local):
   - `node -e "import('./.claude/hooks/rules/session-identity.mjs').then(m => console.log(JSON.stringify(m.execute({session_id:'teste-1234', cwd: process.cwd()}))))"` → contém `"Otto Rios"` e `registry/agents.json`; NÃO contém "Persona desconhecida".
   - `node -e "import('./.claude/hooks/conditions/session-identity.mjs').then(m => { console.log(m.resolvePersonaFromRegistry(process.cwd())?.role); console.log(m.resolvePersonaFromRegistry('C:/nao/existe')); })"` → `orquestrador` e `null`.
4. Fallback preservado: com `registry/agents.json` ausente/corrompido, `resolvePersonaFromRegistry` → `null` e o fluxo legado segue sendo tentado (verificável por leitura do diff; não renomear o arquivo real).
5. Nenhuma mudança de comportamento no deny do `persona-guard` (orquestrador passa; outra persona continua bloqueada nos 3 comandos sensíveis).

```gates
node --check .claude/hooks/conditions/session-identity.mjs
node --check .claude/hooks/rules/persona-guard.mjs
node --check .claude/hooks/rules/session-identity.mjs
cd packages/cli && node --test
```

## Perguntas bloqueantes

1. `mainWorktreePath()` retornar null (fora de repo git) → fail-open silencioso (sem warning novo). Se parecer ambíguo, PARE e comente na issue.
2. Lookup no registry é por **igualdade exata** da chave normalizada — nunca prefixo/substring. Se houver dois agentes no mesmo cwd, vence a entrada exata do cwd da sessão.
3. `status` da entrada do registry (`active`/`finished`) NÃO é filtro nesta fatia — entrada com persona resolve independente do status.
4. Não criar nenhum write-path novo: nada de escrever em `registry/*.json` nesta fatia. Se achar que precisa, PARE e comente na issue.
