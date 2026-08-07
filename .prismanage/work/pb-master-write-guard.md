> **Playbook de implementação** — contrato entre planner → implementador → revisor.
> Hook PreToolUse novo: deny de criação/edição de arquivos no working dir principal em master.

## Objetivo

Adicionar a rule PreToolUse **`master-write-guard`**: **negar (deny)** qualquer
**Write / Edit / MultiEdit / NotebookEdit** cujo arquivo-alvo fique dentro da
**worktree PRINCIPAL quando ela está em branch protegida (master/main) ou
detached** (modelo master-fixo — o dir principal é só ref-alvo de integração,
não lugar de trabalho).

Motivação (pedido do humano, 2026-08-06/07): sessões continuam criando e
editando arquivos direto na árvore da master (ex.: `?? docs/melhorias/` no
`git status` do dir principal), gerando ruído que um `git add -A` acidental
pode engolir para dentro de um PR. Os gates atuais só bloqueiam **verbos git**
(`protected-branch` barra `git commit`/`checkout -b` em master; `dirty-tree`
barra sync em árvore suja) — nenhum gate intercepta a **escrita de arquivo em
si** (Write/Edit), que é onde o trabalho começa.

Resultado observável: `Write`/`Edit` num caminho dentro do dir principal em
master → deny com mensagem ensinando a usar worktree isolada. Escrita em
worktree isolada, fora do repo, ou em prefixo isento (`.prismanage/`) →
permitida.

## Estado atual

### Arquitetura de hooks (toda no origin/master, commit 0d39b33)

- Engine central: `.claude/hooks/entry-points/run.mjs <Evento>` → `engine/runner.mjs`
  descobre `rules/*.mjs`, filtra por `meta.events`, roda em prioridade DESC e
  emite o output JSON da **primeira** regra que produzir resultado non-null
  (fail-open por construção: erro em regra é engolido).
- Contrato de uma rule: `export const meta = { name, events: [...], priority }`,
  `export function matches(input, config) → boolean`,
  `export function execute(input, config) → object|null`. `config` =
  `{ ...configJson, rule: <entrada em config.json para esta rule> }`.
- Deny: `actions/deny.mjs` → `deny(reason)` retorna
  `{ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: reason } }`.
- Precedentes Bash-only (só interceptam `tool_name === 'Bash'`):
  `prismanage-lock` (100), `persona-guard` (200), `dirty-tree` (80),
  `protected-branch` (70), `package-manager` (90), `issue-state-check` (160).
  **Nenhuma rule hoje intercepta Write/Edit/NotebookEdit.**
- `conditions/git-state.mjs` (live + template): `mainWorktreePath()` já faz
  spawn de `git worktree list --porcelain` e pega a 1ª entrada; `currentBranch()`,
  `isMainDir()`, `isTreeDirty()`, `commitsAheadOfMaster()`. Tudo fail-open.
  **Paridade live × template OK (byte-idênticos).**
- `config.json` (live + template): bloco `rules` com `enabled`/`priority`/
  parâmetros por rule (ex.: `protected-branch.branches`). Overrides locais:
  `.prismanage/hooks-overrides.json` (merge por cima).
- Paridade geral `.claude/hooks/**` ↔ `packages/cli/templates/claude/hooks/**`:
  `prismanage setup run claude` espelha template → live; testes
  `test/setup-run-claude.test.mjs` nasceram de dessincronização.
- Testes de rule: `packages/cli/test/hooks-*.test.mjs` importam da **template**
  (ex.: `hooks-issue-state-check.test.mjs` importa
  `../templates/claude/hooks/rules/issue-state-check.mjs` e testa só funções
  puras exportadas + `matches`).

### ⚠️ Divergência pré-existente nos `config.json` (fora de escopo — decisão (c))

Verificado em 2026-08-07 no origin `0d39b33`: os dois `config.json`
**já divergem** (blobs `83cd567` live × `2a08abb` template):

- **live** `.claude/hooks/config.json`: tem campo `message` em 9 rules e **não**
  tem a entrada `issue-state-check`.
- **template** `packages/cli/templates/claude/hooks/config.json`: tem
  `issue-state-check` (priority 160) e `message` apenas em `prismanage-lock`.
- Introduzida por `f0df850` (tocou só o live). Já registrada como falha
  `paridade-live-template-config-json-divergente` em `.prismanage/falhas.md`.

**Decisão do orquestrador (opção c):** NÃO reconciliar essa divergência aqui.
A entrada nova `master-write-guard` é adicionada **byte-idêntica nos dois**
arquivos, preservando o que já difere. O critério de paridade desta issue é
"**delta idêntico**" para o `config.json` (e paridade total para os demais
arquivos). NÃO reordene/não edite nenhuma entrada existente em nenhum dos dois.

### Fatos de git relevantes

- `worktrees/` (agentes) fica FISICAMENTE DENTRO do dir principal →
  casamento de prefixo precisa do **prefixo mais longo**.
- `.prismanage/` contém estado de orquestração: `work/` (playbooks — o
  orquestrador escreve via Write no dir principal ANTES de `make issue`),
  `falhas.md`, `registry/` (gitignored), `config.json` (versionado). Escrita aí
  não pode ser bloqueada, senão o próprio fluxo prismanage quebra.
- `.gitignore`: `worktrees/`, `.prismanage/registry/`, `.prismanage/sessions.json`,
  `.prismanage/agents-state.json` etc. são ignorados; `.prismanage/work/` e
  `.prismanage/falhas.md` NÃO são. Por isso a isenção é por **prefixo de path**
  (`.prismanage/`), não por `git check-ignore`.
- Branch principal = `master`. Modelo master-fixo: dir principal idealmente
  **detached** no topo de master — detached TAMBÉM deve negar (a árvore física
  é a mesma; ninguém escreve no dir principal em nenhum dos dois estados).

## Especificação

### 1. `conditions/git-state.mjs` — novo export `listWorktrees()` (live + template, idêntico)

Adicionar ao final do arquivo (sem tocar nas funções existentes):

```js
/**
 * Lista todas as worktrees via `git worktree list --porcelain`.
 * Primeira entrada = worktree PRINCIPAL. Fail-open: erro/fora de repo → [].
 * @returns {Array<{ path: string, branch: string|null, isMain: boolean }>}
 *   branch = nome curto sem 'refs/heads/' (ex.: 'master'); null se detached.
 */
export function listWorktrees() {
  try {
    const r = spawnSync('git worktree list --porcelain', { shell: true, encoding: 'utf8', timeout: 5000 });
    if (r.status !== 0 || !r.stdout) return [];
    const entries = [];
    let cur = null;
    for (const line of r.stdout.split('\n')) {
      if (line.startsWith('worktree ')) {
        cur = { path: line.slice('worktree '.length).trim(), branch: null, isMain: false };
        entries.push(cur);
      } else if (line.startsWith('branch ') && cur) {
        cur.branch = line.slice('branch '.length).trim().replace(/^refs\/heads\//, '');
      }
    }
    if (entries.length > 0) entries[0].isMain = true;
    return entries;
  } catch {
    return [];
  }
}
```

(imports `spawnSync` e `path` já existem no arquivo; não adicionar novos.)

### 2. `rules/master-write-guard.mjs` (live + template, byte-idênticos)

Docblock no estilo das rules irmãs (resumo do que bloqueia + bloco
"PARA AGENTES — COMO SE PORTAR" com ✅ permitidos / ❌ bloqueados / 💡 se
recebeu deny, apontando `.claude/hooks/HOOKS-CHEATSHEET.md` ao final).
Conteúdo normativo:

```js
import path from 'node:path';
import { listWorktrees } from '../conditions/git-state.mjs';
import { deny } from '../actions/deny.mjs';

export const meta = {
  name: 'master-write-guard',
  events: ['PreToolUse'],
  priority: 85,
};

/** Ferramentas de escrita e o campo de tool_input que carrega o caminho. */
const FILE_TOOL_FIELDS = {
  Write: 'file_path',
  Edit: 'file_path',
  MultiEdit: 'file_path',
  NotebookEdit: 'notebook_path',
};

const DEFAULT_BRANCHES = ['master', 'main'];
const DEFAULT_EXEMPT_PREFIXES = ['.prismanage/'];

/**
 * Extrai o caminho-alvo do tool_input (ou '' se não é ferramenta de escrita).
 * @param {object} input — payload PreToolUse
 * @returns {string}
 */
export function extractTargetPath(input) {
  const field = FILE_TOOL_FIELDS[String(input?.tool_name || '')];
  if (!field) return '';
  return String(input?.tool_input?.[field] || '').trim();
}

export function matches(input) {
  return extractTargetPath(input) !== '';
}

/** Normalização de path-chave: slashes + lowercase (case-insensitive Windows). */
function normPath(p) {
  return String(p || '').replace(/\\/g, '/').toLowerCase();
}

/**
 * Caminho relativo isento por prefixo (estado de orquestração)?
 * Comparação por segmento: '.prismanage/' isenta '.prismanage/x' mas
 * NÃO isenta '.prismanageiro/x'.
 * @param {string} relPath — relativo à raiz da worktree, slashes
 * @param {string[]} [prefixes]
 * @returns {boolean}
 */
export function isExempted(relPath, prefixes = DEFAULT_EXEMPT_PREFIXES) {
  const rel = normPath(relPath).replace(/^\.\//, '');
  return (prefixes || []).some((p) => {
    const pref = normPath(p).replace(/\/+$/, '');
    return pref !== '' && (rel === pref || rel.startsWith(pref + '/'));
  });
}

/**
 * Worktree que contém o caminho (PREFIXO MAIS LONGO vence — worktrees/ fica
 * dentro do dir principal). Fail-open: nenhum contém → null.
 * @param {Array<{path: string, branch: string|null, isMain: boolean}>} entries
 * @param {string} filePath
 * @returns {{ entry: object, relPath: string }|null} relPath com slashes, sem './'
 */
export function findContainingWorktree(entries, filePath) {
  const target = normPath(path.resolve(String(filePath || '')));
  let best = null;
  let bestRoot = '';
  for (const entry of entries || []) {
    const root = normPath(path.resolve(String(entry.path || '')));
    if (!root) continue;
    const rootSlash = root.endsWith('/') ? root : root + '/';
    if (target === root || target.startsWith(rootSlash)) {
      if (!best || root.length > bestRoot.length) {
        best = entry;
        bestRoot = root;
      }
    }
  }
  if (!best) return null;
  const rel = target.slice(bestRoot.length).replace(/^\/+/, '');
  return { entry: best, relPath: rel };
}

export function execute(input, { rule } = {}) {
  const filePath = extractTargetPath(input);
  if (!filePath) return null;

  const entries = listWorktrees();
  if (entries.length === 0) return null; // fail-open: git ausente / fora de repo

  const hit = findContainingWorktree(entries, filePath);
  if (!hit) return null; // fora de qualquer worktree do repo

  // Worktree isolada (não-principal): o agente é dono da árvore → permite.
  if (!hit.entry.isMain) return null;

  const branches = Array.isArray(rule?.branches) && rule.branches.length > 0
    ? rule.branches : DEFAULT_BRANCHES;
  const exempt = Array.isArray(rule?.exemptPrefixes)
    ? rule.exemptPrefixes : DEFAULT_EXEMPT_PREFIXES;
  if (isExempted(hit.relPath, exempt)) return null;

  const branch = hit.entry.branch; // null = detached
  // Em branch NÃO protegida no dir principal → fora do escopo desta regra
  // (protected-branch cobre commit/criação de branch aí).
  if (branch !== null && !branches.includes(branch)) return null;

  const motivo = branch !== null
    ? `está na branch protegida '${branch}'`
    : 'está detached (modelo master-fixo: o dir principal é só ref-alvo de integração)';
  return deny(
    `prismanage: o arquivo '${filePath}' fica no working dir PRINCIPAL, que ${motivo} — ` +
    `criar/editar arquivos aí é bloqueado (master-write-guard). ` +
    `Trabalhe isolado: 'prismanage github sync start <issue>' (ou 'prismanage agent sync start <nome>') ` +
    `cria worktree própria. Artefatos de orquestração em .prismanage/ continuam permitidos.`
  );
}
```

Regras de comportamento (o revisor cobra):
- Fail-open absoluto: `listWorktrees()` vazio/erro → `null` (permite). Nenhum throw.
- Somente leitura de estado git (`git worktree list --porcelain`); NUNCA escrever nada.
- Sem rede, sem spawn do CLI prismanage (esta rule é git-only, hot path).
- Edit de arquivo JÁ EXISTENTE na master também é negado (não só criação).
- Fora de qualquer worktree (ex.: `C:/Users/x/tmp.md`, scratchpad) → permite.

### 3. `config.json` (live + template) — nova entrada em `"rules"`

Adicionar **exatamente** este bloco nos DOIS arquivos, preservando o restante
de cada um como está (decisão (c) — delta idêntico, sem reconciliar a
divergência pré-existente):

```json
"master-write-guard": {
  "enabled": true,
  "priority": 85,
  "branches": ["master", "main"],
  "exemptPrefixes": [".prismanage/"]
}
```

Sem campo `message` (a rule monta a própria mensagem específica, como
`protected-branch`/`dirty-tree`). NÃO reordene/não altere nenhuma entrada
existente em nenhum dos dois arquivos.

### 4. Teste `packages/cli/test/hooks-master-write-guard.test.mjs`

Padrão `hooks-issue-state-check.test.mjs`: `node:test` + `node:assert/strict`,
importando da **template** (`../templates/claude/hooks/rules/master-write-guard.mjs`),
testando só as partes puras (nada de spawn):

- `extractTargetPath`: Write/Edit → `file_path`; NotebookEdit → `notebook_path`;
  Bash/Read → `''`; Write sem `file_path` → `''`.
- `matches`: Write com path → true; Read → false.
- `isExempted`: `.prismanage/work/pb.md` → true; `.prismanage` (exato) → true;
  `.prismanageiro/x.md` → **false** (limite de segmento); `docs/x.md` → false;
  forma com backslash (`.prismanage\\falhas.md`) → true.
- `findContainingWorktree`: fixture
  `[{path:'C:/repo', branch:'master', isMain:true}, {path:'C:/repo/worktrees/i1', branch:'feat/issue-1', isMain:false}]` —
  arquivo na worktree isolada → entry dela (prefixo mais longo);
  `C:/repo/packages/cli/src/x.mjs` → main + relPath `packages/cli/src/x.mjs`;
  `C:/outro/lugar/x.md` → null; case-insensitive/backslash (`c:\\REPO\\docs\\x.md`) → main.
- `meta.events` inclui `'PreToolUse'`; `meta.name === 'master-write-guard'`.

### 5. Fora de escopo (NÃO fazer)

- NÃO reconciliar a divergência pré-existente dos `config.json` (decisão (c);
  flaw `paridade-live-template-config-json-divergente` cobre o re-sync próprio).
- NÃO criar/editar `HOOKS-CHEATSHEET.md` (não existe no origin/master; outra
  sessão tem versão staged no dir principal — colisão; a linha do
  master-write-guard entra como follow-up já registrado em `.prismanage/falhas.md`).
- NÃO mexer em `settings.json` (o engine já cobre PreToolUse via `entry-points/run.mjs`).
- NÃO interceptar tool `Bash` (detecção de criação de arquivo via comando
  arbitrário é inviável sem falsos positivos; verbos git de escrita já têm gates).
- NÃO tocar em nenhuma rule existente nem em `packages/cli/src/**`.

## Arquivos

**criar:**
- `.claude/hooks/rules/master-write-guard.mjs`
- `packages/cli/templates/claude/hooks/rules/master-write-guard.mjs` (idêntico)
- `packages/cli/test/hooks-master-write-guard.test.mjs`

**alterar:**
- `.claude/hooks/conditions/git-state.mjs` (apenas ADICIONAR `listWorktrees`)
- `packages/cli/templates/claude/hooks/conditions/git-state.mjs` (mesma adição)
- `.claude/hooks/config.json` (ADICIONAR entrada `master-write-guard`, sem tocar no resto)
- `packages/cli/templates/claude/hooks/config.json` (mesma adição, sem tocar no resto)

**NÃO tocar:**
- qualquer outra rule/condition/action/engine
- `packages/cli/src/**`, `settings.json`, `HOOKS-CHEATSHEET.md`

## Critérios de aceite

1. Gates abaixo passam (node --check + teste novo verde).
2. Paridade:
   - rule (live × template) e `git-state.mjs` (live × template) → **byte-idênticos** em cada par.
   - `config.json` → **delta idêntico**: o bloco `master-write-guard` é
     byte-idêntico nos dois; a divergência pré-existente (Estado atual) é
     preservada, NÃO reconciliada. Nenhuma entrada existente foi reordenada/editada.
3. Exercício real (orquestrador roda fora dos gates — depende do estado local):
   - Write em path do dir principal (ex.: `docs/x.md`) com main em master → deny.
   - Write em path de worktree isolada → permite.
   - Write em `.prismanage/work/x.md` no dir principal → permite.
4. Fail-open: `listWorktrees()` retornando `[]` → `execute` retorna `null`.
5. Nenhuma mudança de comportamento das rules existentes (diff só adiciona).

```gates
node --check .claude/hooks/rules/master-write-guard.mjs
node --check .claude/hooks/conditions/git-state.mjs
node --check packages/cli/templates/claude/hooks/rules/master-write-guard.mjs
node --check packages/cli/templates/claude/hooks/conditions/git-state.mjs
node --check packages/cli/test/hooks-master-write-guard.test.mjs
cd packages/cli && node --test test/hooks-master-write-guard.test.mjs
```

## Perguntas bloqueantes

1. ~~Divergência pré-existente dos `config.json`~~ — **RESOLVIDA (decisão (c)):**
   o delta `master-write-guard` é byte-idêntico nos dois; a divergência
   pré-existente é preservada, NÃO reconciliada. Prosseguir.
2. Se `cd packages/cli && node --test test/hooks-master-write-guard.test.mjs`
   falhar por import (path da template), PARE e comente — não reorganize os
   testes existentes.
3. Falhas em OUTROS arquivos de teste (ex.: `prismanage.test.mjs`,
   `setup-run-claude.test.mjs`) são pré-existentes conhecidas (flaws
   `teste-contrato-rejeita-action-phase`, `testes-pre-existentes-falham-master-pos442`)
   — NÃO tente corrigi-las nesta issue.
4. Se precisar mudar `settings.json` ou qualquer rule existente para o deny
   funcionar, PARE e comente na issue.
