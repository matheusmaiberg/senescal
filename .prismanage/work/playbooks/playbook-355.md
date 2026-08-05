# Playbook — Issue #355: F3 — Personas com extends (ADR + _base/ + concretas)

> **Playbook de implementação**

## Objetivo

Introduzir herança entre personas (system prompts de agents) — criar personas base (`_base/`) + personas concretas com `extends`, com loader/resolver/renderer próprios, de modo que o boilerplate comum (leitura obrigatória, regra de ambiguidade, convenções) viva apenas nas bases (DRY). `setup run claude` passa a renderizar personas em `.claude/agents/` (compatível com Claude Code) resolvendo extends em load-time. ADR canônico documenta a semântica de merge.

---

## 1. Estado atual (parseado)

### 1.1 Agents hoje (6 arquivos independentes em `packages/cli/templates/claude/agents/`)

```
analista.md  github-implementor.md  prismanage-orchestrator.md
pr-reviewer.md  spec-planner.md  test-author.md
```

Cada agent tem frontmatter próprio + corpo markdown completo. **Zero herança** — boilerplate duplicado entre agents do mesmo "tipo de trabalho":

- Todos repetem a seção "Leitura obrigatória" (`desacoplamento-pragmatico.md`)
- Todos repetem as regras de ambiguidade (`prismanage github sync journal ... --actor <papel>`)
- Todos repetem as convenções de commit/stage ("Nunca `git add -A`", Conventional Commits)
- Implementor e reviewer ambos mencionam a divisão tripartida de papéis (planner/implementor/reviewer)

Exemplo de frontmatter atual (github-implementor.md):

```yaml
---
name: github-implementor
description: |
  Subagente que implementa uma issue no repositório {{REPO}}.
  ...
color: {{AGENT_COLOR}}
tools: ["Read", "Write", "Edit", "Bash", "Glob", "Grep"]
prismanage_version: {{PRISMANAGE_VERSION}}
agent_revision: 2
---
```

### 1.2 `setup/run/claude.mjs` (linhas-chave)

```js
// lista recursiva de templates/claude/ e copia tudo pra .claude/
const files = listFiles(TEMPLATES_DIR).filter(f => f !== SETTINGS_SNIPPET)
for (const rel of files) {
  const dst = nodePath.join(paths.root, '.claude', rel)
  // ... substitui tokens, carimba cor, grava
}
// gera agents.md via generateClaudeIndices() (varre .claude/agents/ já copiado)
```

Hoje copia `agents/*.md` direto pra `.claude/agents/` — sem resolver herança (porque não existe).

### 1.3 Parser de frontmatter já existe (DRY)

`.claude/workflows/lib/instructions.mjs` tem um parser de frontmatter robusto (`parseInstruction`):
- dotted keys (`vars.required` → `meta.vars.required`)
- valores: string/number/boolean/array inline
- comentários no frontmatter (`#`)
- cache em memória

A F3 deve **reaproveitar** esse parser (extraindo pra um módulo compartilhado) — não re-implementar.

### 1.4 Dupla fonte de verdade

- `agents.md` é auto-generated (por `generateClaudeIndices()` em `setup/lib/claude-index.mjs`)
- agents/ em `templates/claude/agents/*.md` são a fonte manual
- A F3 inverte: personas/ vira a fonte; agents/ vira output renderizado; agents.md continua derivado

### 1.5 `lib/personas.mjs` NÃO é o alvo

O módulo existente `packages/cli/src/lib/personas.mjs` trata de **identidade realista** (nome/cargo/voice/githubLogin do roster) — ortogonal ao que a F3 faz. A F3 trata de **system prompts com herança**. Os dois módulos coexistem sem conflitar.

---

## 2. Especificação

### 2.1 ADR: semântica de merge (criar `docs/adr/0001-personas-extends.md`)

Decisões canônicas (valem pra sempre, não só pra esta feature):

| Campo        | Semântica       | Justificativa                                                                 |
|--------------|-----------------|-------------------------------------------------------------------------------|
| `tools`      | **union**       | base define o mínimo; concrete pode expandir, nunca restringir (ISP)          |
| `description`| **override**    | descrição é específica da persona concreta                                    |
| `color`      | **override**    | cada persona tem sua cor própria                                              |
| `body`       | **prepend**     | base vem primeiro (contexto comum); concrete complementa/refina (DRY)         |
| `name`       | **override**    | nome é identificador único                                                    |
| `extends`    | — (metadado)    | resolvido em load-time; não aparece no output renderizado                     |
| demais campos do frontmatter | **override** | concrete vence; base é fallback                                 |

**Regra de cycle:** `extends` não pode formar ciclos. Resolver lança se detectar ciclo (DFS com visited set).

**Regra de profundidade:** no máximo 1 nível de extends (concrete → base). Bases NÃO extends outras bases (evita cascata frágil). Validar no loader.

### 2.2 Estrutura de arquivos (templates)

```
packages/cli/templates/claude/
├── personas/
│   ├── _base/
│   │   ├── implementor.md      # NOVO — base pra quem implementa
│   │   ├── reviewer.md         # NOVO — base pra quem revisa
│   │   └── planner.md          # NOVO — base pra quem planeja
│   ├── github-implementor.md   # NOVO — extends _base/implementor
│   ├── pr-reviewer.md          # NOVO — extends _base/reviewer
│   ├── spec-planner.md         # NOVO — extends _base/planner
│   ├── prismanage-orchestrator.md  # NOVO — standalone
│   ├── analista.md             # NOVO — standalone
│   └── test-author.md          # NOVO — standalone
├── agents/                     # REMOVER na F5 (ainda presente na F3 como deprecated)
│   └── ... (6 arquivos atuais — congelados, não editar mais)
├── instructions/               # fora de escopo (F2 já cuidou)
├── workflows/                  # fora de escopo (F4 já cuidou)
└── ...
```

**Frontmatter de persona concreta com extends:**

```yaml
---
name: github-implementor
extends: _base/implementor    # relativo a personas/, sem .md
description: |
  Subagente que implementa uma issue no repositório {{REPO}}.
  ...
color: {{AGENT_COLOR}}
tools: ["Read", "Write", "Edit", "Bash", "Glob", "Grep"]
prismanage_version: {{PRISMANAGE_VERSION}}
agent_revision: 1
---

# Especificidades do github-implementor

<corpo que complementa o _base/implementor.md>
```

**Frontmatter de persona base:**

```yaml
---
name: _base/implementor       # começa com _base/ (convenção de namespace)
# SEM extends — base é folha da herança
description: |
  Base compartilhada por personas que IMPLEMENTAM código.
  Não é uma persona standalone — é um template de herança.
tools: ["Read", "Glob", "Grep"]   # mínimo comum
---

# Papel base: Implementador

<corpo compartilhado: leitura obrigatória, regra de ambiguidade, convenções de commit, etc>
```

**Importante:** o nome da base começa com `_base/` (convenção). O loader identifica bases por esse prefixo — bases NÃO são renderizadas como agents standalone (não geram `.claude/agents/_base/implementor.md`).

### 2.3 Módulos novos

#### 2.3.1 `packages/cli/src/lib/frontmatter.mjs` (NOVO — extração DRY)

Extrair o parser de frontmatter de `.claude/workflows/lib/instructions.mjs` pra um módulo compartilhado:

```js
// Assinatura canônica:
export function parseFrontmatter(raw, sourceName = '<anon>') → { meta, body }
```

- Move as funções `parseInstruction`, `parseValue`, `FM_DELIM` de instructions.mjs pra frontmatter.mjs
- instructions.mjs passa a importar de frontmatter.mjs (DRY)
- personas-loader.mjs também importa de frontmatter.mjs (DRY)
- Testes existentes de instructions.mjs continuam passando (comportamento preservado)

#### 2.3.2 `packages/cli/src/lib/personas-loader.mjs` (NOVO)

Lê personas do disco, parseia frontmatter, cacheia em memória. API análoga a `instructions.mjs`:

```js
export async function loadPersona(name, personasDir)
  → { meta, body }  // persona bruta (sem resolver extends)

export async function listPersonas(personasDir)
  → string[]  // nomes de todas as personas (inclui bases)

export async function listConcretePersonas(personasDir)
  → string[]  // só as não-bases (nomes que não começam com _base/)

// interno:
async function resolvePersonaPath(name, personasDir) → path
```

**Validações no load:**
- `extends` não pode apontar pra base inexistente → throw
- base não pode ter `extends` próprio (profundidade máx 1) → throw
- persona base DEVE ter nome começando com `_base/` → throw se violar

#### 2.3.3 `packages/cli/src/lib/personas-resolver.mjs` (NOVO — lógico puro)

Aplica extends em memória (sem I/O). Recebe persona bruta + mapa de bases já carregadas.

```js
export function resolvePersona(persona, bases) → { meta, body }
  // persona: { meta, body } da persona concreta
  // bases: Map<name, { meta, body }> das bases já carregadas
  // return: persona resolvida (meta/body finais, prontos pra gravar)

export function detectCycle(persona, bases) → string[] | null
  // return: array do ciclo (ex.: ["a", "b", "a"]) ou null se acyclic
```

**Algoritmo de merge (conforme ADR 2.1):**

```js
function mergePersona(base, concrete) {
  return {
    meta: {
      ...base.meta,
      ...concrete.meta,                         // override na maioria dos campos
      tools: union(base.meta.tools, concrete.meta.tools),  // union especial
      extends: undefined,                        // não propaga
    },
    body: `${base.body}\n\n${concrete.body}`,   // prepend: base primeiro
  }
}
```

#### 2.3.4 `packages/cli/src/setup/lib/personas-renderer.mjs` (NOVO)

Orquestra load → resolve → render (aplica tokens) → grava em `.claude/agents/`:

```js
export async function renderPersonas({ personasDir, outputDir, subs, overwrite, dryRun })
  → { created: [], skipped: [], errors: [] }
```

- Varre `personasDir` (recursivo)
- Pula `_base/*` (não gera output pra bases)
- Pra cada persona concreta: load → resolve → aplica tokens (`{{REPO}}`, `{{AGENT_COLOR}}`, `{{PRISMANAGE_VERSION}}`) → grava em `outputDir/<name>.md`
- Aplica cor do roster (reutiliza `rosterColorFor` de setup/run/claude.mjs — **mover** pra módulo compartilhado se necessário)
- Aplica model pin (reutiliza `modelPinFor`/`applyModelLine`)

### 2.4 Mudança em `setup/run/claude.mjs`

- Loop principal continua listando `templates/claude/` — MAS:
  - **pasta `agents/`**: **NÃO copiar mais** (congelada, será removida na F5). Pular se encontrar.
  - **pasta `personas/`**: delegar pro `renderPersonas()` que resolve extends e grava em `.claude/agents/`.
- `generateClaudeIndices()` continua funcionando (varre `.claude/agents/` que agora é output renderizado).
- Staleness/color-drift/model-drift continuam funcionando (comparam instalado × esperado — o "esperado" agora é o output do renderer, não o template cru).

### 2.5 `agents.md` auto-generated — sem mudança

O `generateClaudeIndices()` continua varrendo `.claude/agents/`. A diferença é que agora `.claude/agents/` é output renderizado (com extends resolvido) em vez de cópia direta. Fonte da verdade migrou de `agents/` pra `personas/` — mas o índice não precisa saber disso.

---

## 3. Arquivos a tocar

### criar:

- `docs/adr/0001-personas-extends.md` — ADR canônico (semântica de merge)
- `packages/cli/src/lib/frontmatter.mjs` — parser compartilhado (extração DRY)
- `packages/cli/src/lib/personas-loader.mjs` — lê personas do disco
- `packages/cli/src/lib/personas-resolver.mjs` — aplica extends em memória
- `packages/cli/src/setup/lib/personas-renderer.mjs` — orquestra load → resolve → grava
- `packages/cli/templates/claude/personas/_base/implementor.md`
- `packages/cli/templates/claude/personas/_base/reviewer.md`
- `packages/cli/templates/claude/personas/_base/planner.md`
- `packages/cli/templates/claude/personas/github-implementor.md` (extends _base/implementor)
- `packages/cli/templates/claude/personas/pr-reviewer.md` (extends _base/reviewer)
- `packages/cli/templates/claude/personas/spec-planner.md` (extends _base/planner)
- `packages/cli/templates/claude/personas/prismanage-orchestrator.md` (standalone)
- `packages/cli/templates/claude/personas/analista.md` (standalone)
- `packages/cli/templates/claude/personas/test-author.md` (standalone)
- `packages/cli/test/frontmatter.test.mjs`
- `packages/cli/test/personas-loader.test.mjs`
- `packages/cli/test/personas-resolver.test.mjs`
- `packages/cli/test/personas-renderer.test.mjs`

### alterar:

- `packages/cli/src/setup/run/claude.mjs` — pular `agents/`, delegar `personas/` pro renderer
- `.claude/workflows/lib/instructions.mjs` — trocar parser local por `import { parseFrontmatter } from '#lib/frontmatter'` (DRY). Comportamento preservado (refatoração pura).

### NÃO tocar:

- `packages/cli/src/lib/personas.mjs` — identidade realista, ortogonal
- `packages/cli/src/lib/roster.mjs`
- `.claude/instructions/` (F2 já cuidou)
- `.claude/workflows/` (F4 já cuidou, exceto instructions.mjs que é refatoração DRY)
- `packages/cli/templates/claude/agents/*.md` — congelados; F5 remove
- `.claude/agents/*.md` — continua sendo output; não mexer manual

---

## 4. Critérios de aceite

```gates
# 1. tipos
cd packages/cli && pnpm exec tsc --noEmit

# 2. testes novos (frontmatter, loader, resolver, renderer)
cd packages/cli && node --test test/frontmatter.test.mjs
cd packages/cli && node --test test/personas-loader.test.mjs
cd packages/cli && node --test test/personas-resolver.test.mjs
cd packages/cli && node --test test/personas-renderer.test.mjs

# 3. testes existentes (refatoração DRY não quebrou instructions)
cd packages/cli && node --test test/setup-run-claude.test.mjs

# 4. suite completa (nenhum teste pré-existente quebrou)
cd packages/cli && node --test

# 5. smoke end-to-end: setup run claude renderiza personas corretamente
cd packages/cli && node bin/prismanage.mjs setup run claude --dry-run
# Esperado: lista personas criadas (github-implementor, pr-reviewer, spec-planner, etc)
# Esperado: NÃO lista agents/ antigos como "seriam criados"

# 6. snapshot test do output renderido
# Comparar .claude/agents/github-implementor.md gerado com snapshot esperado
# (pelo menos: tem o corpo do _base/implementor.md + o corpo específico)
```

### Critérios qualitativos:

- [ ] ADR documenta as 6 decisões de merge (tools/description/color/body/name/extends)
- [ ] Bases (`_base/*.md`) NÃO geram output em `.claude/agents/`
- [ ] Personas concretas sem `extends` funcionam como hoje (compat retro)
- [ ] Ciclo de extends detectado e rejeitado com mensagem clara
- [ ] Profundidade > 1 rejeitada (base não pode ter extends)
- [ ] `extends` pra base inexistente lança erro com nome da base faltando
- [ ] `agents.md` continua sendo gerado (agora a partir de output renderizado)
- [ ] Boilerplate comum (leitura obrigatória, regra de ambiguidade, convenções) vive APENAS em `_base/*.md`, não duplicado nas concretas
- [ ] Parser de frontmatter compartilhado (instructions.mjs usa o mesmo) — DRY
- [ ] `setup run claude --dry-run` mostra as personas que seriam renderizadas

---

## 5. Perguntas bloqueantes

Se qualquer uma dessas for ambígua, **PARE e comente na issue** antes de improvisar:

1. **Conteúdo das bases:** o corpo do `_base/implementor.md` deve incluir a seção "Leitura obrigatória" (desacoplamento-pragmatico.md) e "Regra de ambiguidade"? Ou deixar esse boilerplate em cada concreta?
   - **Recomendação do orquestrador:** SIM, mover pra base. Esse é exatamente o ponto da F3 (DRY).

2. **`test-author` com extends?** test-author tem similaridades com implementor (escreve código, segue issue, commita). Faz sentido extends `_base/implementor`?
   - **Recomendação:** NÃO. test-author tem escopo e restrições muito específicas (só testes, commita só arquivos de teste). Standalone é mais claro.

3. **Migração hard vs soft na F3?**
   - Hard: F3 já remove `templates/claude/agents/` (mais limpo, mais arriscado)
   - Soft: F3 cria `personas/`, `agents/` fica congelado como fallback, F5 remove
   - **Recomendação:** SOFT. O corpo da issue #359 (F5) explicitamente fala em "remover agents/ antigos" — isso é trabalho da F5, não da F3. A F3 cria o mecanismo novo; a F5 limpa o velho.

4. **`_base/` dentro de `personas/` ou em diretório separado (`personas-base/`)?**
   - **Recomendação:** dentro de `personas/_base/`. Namespace unificado, prefixo `_base/` já distingue.

5. **Extração do parser pra `lib/frontmatter.mjs` — fazer na F3 ou deixar como follow-up?**
   - **Recomendação:** FAZER NA F3. É DRY fundamental e pequeno (só mover funções + ajustar imports). Se deixar pra depois, personas-loader.mjs nasce com parser duplicado e ninguém mais volta pra refatorar.

---

## 6. Milestone e ordem

- **Milestone:** 29 (workflows-deterministicos-v2)
- **Fase:** F3 (de 6: F0, F1, F2 já fechadas; F4 já fechada; F5 vem depois)
- **Dependência:** #353 (F2 — já CLOSED ✓)
- **Dependentes:** #359 (F5 — aguarda esta)
- **Branch esperada:** `feat/issue-355` (nova feature)

---

## 7. Ordem de implementação sugerida

1. ADR (`docs/adr/0001-personas-extends.md`)
2. `lib/frontmatter.mjs` + testes (refatoração DRY)
3. `instructions.mjs` — trocar parser por import de frontmatter.mjs
4. `lib/personas-loader.mjs` + testes
5. `lib/personas-resolver.mjs` + testes
6. Templates: `_base/*.md` + personas concretas
7. `setup/lib/personas-renderer.mjs` + testes
8. `setup/run/claude.mjs` — pular agents/, delegar personas/ pro renderer
9. Smoke test end-to-end (`setup run claude --dry-run`)
10. Commit + gates verdes

---

## 8. Definição de "pronto"

- [ ] Todos os gates acima verdes
- [ ] PR aberto com `Closes #355` no body
- [ ] Revisão aprovada
- [ ] Milestone 29 atualizado (issue fechada)
- [ ] `agents.md` gerado reflete personas novas
- [ ] Boilerplate comum removido das personas concretas (movido pras bases)
