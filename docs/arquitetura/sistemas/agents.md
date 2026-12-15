# Sistema de agents

> **Pergunta canônica:** "Qual o contrato de um agent/template (frontmatter,
> persona, packet)?"
>
> **Replicação:** este documento é **molde + valores específicos**. Seções
> marcadas `[MOLDE]` são reutilizáveis por outros repositórios que adotarem a
> convenção — basta substituir os valores entre `«…»`. Seções `[ESPECÍFICO]`
> descrevem o senescal em si; outros repos as reescrevem com os próprios
> papéis, personas e caminhos.

---

## 1. O que é `[MOLDE]`

Um **agent** é um arquivo `.md` com frontmatter YAML + corpo markdown que
define um **papel executável** dentro do fluxo de coordenação. O orquestrador
não cola contexto no prompt — ele passa só `#N + papel + task`; o agent busca
o próprio contexto via comando determinístico (`check packet`). O contrato
entre orquestrador e agent é, portanto, o **frontmatter** (metadados) + o
**corpo** (instrução) + o **packet** (contexto carregado em runtime).

O valor desse desenho: o prompt de handoff é mínimo e determinístico, o
contexto é sempre lido da fonte de verdade (a issue no GitHub), e a persona,
as ferramentas permitidas e o modelo ficam declarativos — não espalhados em
código do orquestrador.

---

## 2. Contrato do arquivo de agent `[MOLDE]`

Toda persona vive em `«packages/cli/templates/claude/personas/»/<role>.md` e é
renderizada pelo setup em `.claude/agents/<role>.md`. A estrutura é fixa:

### 2.1 Frontmatter YAML

```yaml
---
name: github-implementor
description: |
  Subagente que implementa uma issue no repositório {{REPO}}.
  Recebe issue_number, title e branch, mais um ponteiro pro contrato completo
  (check packet — o body-playbook chega por ele, não colado no prompt).
color: {{AGENT_COLOR}}
tools: ["Read", "Write", "Edit", "Bash", "Glob", "Grep"]
senescal_version: {{SENESCAL_VERSION}}
agent_revision: 2
---
```

| Campo | Obrigatório | Significado |
|---|---|---|
| `name` | sim | Identificador do agent (basename do arquivo sem `.md`) |
| `description` | sim | Descrição curta + exemplos de uso (aparece no listing do Claude) |
| `color` | não | Cor do roster (render no status/prompt) |
| `tools` | sim | Lista **fechada** de ferramentas permitidas — é o gate de surface |
| `senescal_version` | sim | Versão do CLI no momento do provisionamento (token `{{SENESCAL_VERSION}}`) |
| `agent_revision` | sim | Número inteiro — incrementa quando a persona muda. Carimbo de revisão serializado no render (invisível à IA); a detecção de staleness é por conteúdo/versão no gate de release (`release/lib/agents-sync.mjs`: `want = versão#revisão`), não no `setup run claude` |
| `model` | não | Pin de modelo (default: `inherit`, herda o da sessão). Sobreposto por `personas.<role>.model` em `.senescal/agents.json` |

Tokens substituídos no provisionamento (`setup run claude`):
`{{REPO}}`, `{{OWNER}}`, `{{REPO_NAME}}`, `{{SENESCAL_VERSION}}`,
`{{AGENT_COLOR}}`. `WORKDIR` **não** é bakeado — o template resolve a raiz em
runtime (`git worktree list --porcelain`, 1ª entrada; ver issue #69).

### 2.2 Corpo markdown

O corpo é a **instrução do papel** — persona, invariantes, passos, exemplos,
checklist. É a parte que o modelo lê. Deve ser autocontida: todo agent precisa
declarar "o que eu NUNCA faço" (ex.: `github-implementor` nunca faz push/PR).

---

## 3. Personas `[MOLDE]`

Persona = nome fictício, cargo e voz de um papel. Mapeamento papel → persona
fica em `«.senescal/agents.json»`, no campo `personas` — fonte primária
versionada (`src/lib/agents-registry.mjs`, `resolvePersonasSource()`).
`agents.personas` em `.senescal/config.json` é só fallback depreciado
(legado, com warning 1×/processo):

```json
{
  "personas": {
    "github-implementor": {
      "name": "Cleverson",
      "title": "Executor",
      "voice": "…",
      "githubLogin": "…",
      "tokenEnv": "CLEVERSON_GH_TOKEN"
    }
  }
}
```

Campos opcionais por modo:
- **Modo leve** (só nome ± `title`/`voice`): a persona assina pelo nome e
  posta com a sessão `gh auth` do dono.
- **Modo completo** (`tokenEnv` declarado): exige `githubLogin` — é atômico.

Resolução em runtime:

```bash
senescal agent check persona github-implementor --json
# → { ok: true, name: "Cleverson", title: "Executor", ... }
```

O orquestrador deve referir-se ao agent por **"Nome Sobrenome (Função)"** em
vez do rótulo técnico. Fonte única de verdade: `src/lib/personas.mjs` (camada
0, vazia no núcleo) + `src/lib/agents-registry.mjs` — conteúdo vem sempre do
projeto consumidor (`.senescal/agents.json`; config.json é fallback depreciado).

---

## 4. Packet `[MOLDE]`

Packet é o **contrato de contexto** que o agent recebe ao começar. Em vez de
colar o corpo da issue no prompt do orquestrador (o que desperdiça janela e
mistura papéis), o agent recebe só `#N + papel + task` e chama:

```bash
senescal github check packet <N> --role <papel>
```

O comando (`src/github/check/packet.mjs`):
1. Resolve a issue (`<N>` posicional — número ou substring — ou `--issue <n>`).
2. Monta o `ContextPacket` via `readContext()` (body + spec + journal + reviews).
3. Recorta por papel via `renderForRole()` — cada papel tem uma **view**
   (`src/lib/context/render.mjs`, `ROLE_VIEWS`):

| Papel | O que o packet entrega |
|---|---|
| `spec-planner` | Tudo, sem corte — re-especifica, precisa do histórico completo |
| `implementor` | body + spec + último review + journal recente (tail 5) |
| `pr-reviewer` | body + spec + todos os reviews (re-review lê rodadas anteriores) + journal tail 3 |
| `orquestrador` | journal completo + reviews + body, SEM spec |
| `test-author` | body + spec + journal (tail 5), SEM reviews |
| `analista` | body + reviews + journal (tail 10), SEM spec (`src/lib/roles.mjs`, view do papel) |
| `humano` | Tudo (é também a DEFAULT_VIEW de papéis custom) |

**Recorte determinístico, fonte externa:** o context chega EXPANDIDO pelo
comando, não carregado pela janela do orquestrador. A issue continua sendo o
contrato — quem o entrega é o `check packet`. Fallback se o comando degradar
(sem auth/rede): `gh issue view <N> --json state,body` (leitura crua).

---

## 5. Templates vs ativos `[MOLDE]`

Dois diretórios com papéis distintos:

| Caminho | O que é | Dono | Versionado? |
|---|---|---|---|
| `«packages/cli/templates/claude/personas/»` | Personas (fonte de verdade; renderizam em `.claude/agents/`) | CLI | Sim |
| `.claude/agents/` | Ativos provisionados (render das personas) | Projeto consumidor | Sim (parcial) |

Ciclo de provisionamento (`senescal setup run claude`):
1. Lista recursiva dos templates (`templates/claude/`); personas são
   renderizadas por `renderPersonas()` (`src/setup/lib/personas-renderer.mjs`)
   em `.claude/agents/`.
2. Substitui tokens (`{{REPO}}`, `{{SENESCAL_VERSION}}`, `{{AGENT_COLOR}}`…).
3. **Default é sobrescrever**: o caller deriva `overwrite` de
   `args.flags?.['preserve-existing'] !== true` (`src/setup/run/claude.mjs`) e o
   passa ao `renderPersonas()` (cujo default próprio é `overwrite = false`);
   `--preserve-existing` pula arquivos já presentes.
4. Gera índices (`setup/lib/claude-index.mjs`).

`setup run claude` também detecta **drift** de cor (roster) instalado ×
esperado — `colorDriftOf()` em `src/setup/run/claude.mjs`. Model pin vem de
`personas.<role>.model` em `.senescal/agents.json`.

---

## 6. Agents canônicos `[ESPECÍFICO — senescal]`

| Agent | Papel | Tools | Descrição |
|---|---|---|---|
| `spec-planner.md` | Arquiteto | Read, Grep, Glob, Bash, Write, Edit | Decide arquitetura, escreve issue-playbook. Convocado só em ambiguidade, arquitetura complexa ou reprovação repetida (3ª falha) — caso comum, orquestrador escreve direto |
| `github-implementor.md` | Implementador | Read, Write, Edit, Bash, Glob, Grep | Executa a issue-playbook à risca. NUNCA faz push/PR/merge. PARA em ambiguidade e registra no diário |
| `pr-reviewer.md` | Revisor | Read, Grep, Glob, Edit, Write, Bash | Revisa diff em 2 dimensões (correção + arquitetura). NUNCA aprova bug; NUNCA mergeia |
| `test-author.md` | TDD | Read, Write, Edit, Bash, Glob, Grep | Escreve testes que falham ANTES do implementor. Commita SÓ arquivos de teste. Registra test-lock no diário |
| `analista.md` | Meta-melhoria | Read, Grep, Glob, Bash | Roda DEPOIS do merge. Procura gaps no próprio senescal (cru, resultado errado, handoff-humano). NUNCA bloqueia |
| `senescal-orchestrator.md` | Orquestrador | Read, Write, Edit, Bash, Glob, Grep | Coordena o ciclo `context → start → implementar → push → pr → review → done` |

Todos herdam o modelo da sessão (`CLAUDE_CODE_SUBAGENT_MODEL='inherit'`) —
nenhum pin por padrão. Pin explícito via `personas.<role>.model` em `.senescal/agents.json`.

---

## 7. Skill vs agent `[ESPECÍFICO — senescal]`

O `senescal-orchestrator` é **ambos**: agent (`.claude/agents/senescal-orchestrator.md`)
**e** skill (`.claude/skills/senescal-orchestrator.md`). A diferença:

| | Agent | Skill |
|---|---|---|
| O que é | Subagente executável (Claude `Agent()`) | Injeção de contexto na sessão atual |
| Quando o Claude carrega | Quando orquestrador delega | Quando o tópico é roteado pelo nome |
| Janela | Isolada (prompt próprio) | Compartilhada com o orquestrador |
| Uso típico | "delegue ao implementor" | "Use quando for o agente principal" |

O **skill** `senescal-orchestrator` é complementar ao skill `senescal` —
fonte única de ambiente é o skill `senescal`; o skill de orquestração cobre
só o fluxo. O **agent** `senescal-orchestrator` é a forma executável do
mesmo papel, delegável via `Agent(subagent_type: "senescal-orchestrator")`.

Regra prática: se você **é** o orquestrador, carregue o skill. Se você quer
**delegar** a orquestração a um subagente, convoque o agent.

---

## 8. Handoff `[MOLDE]`

Regra dura: o orquestrador NUNCA cola o body da issue no prompt do
subagente. O handoff carrega só:

```
#N + papel + task + branch
```

O subagente auto-carrega o contexto no 1º passo:

```bash
senescal github check packet <N> --role <papel>
```

Por quê:
1. **Janela econômica** — o orquestrador não acumula corpos de issue.
2. **Contrato como fonte** — a issue no GitHub é a verdade; não a memória do orquestrador.
3. **Recorte por papel** — o `pr-reviewer` não recebe o mesmo que o `implementor`.
4. **Reprodutível** — fallback determinístico (`gh issue view`) se o comando degradar.

O mesmo princípio vale na ponte Claude ↔ Kimi: o Kimi recebe `#N + papel` e
roda o mesmo `check packet` (ou, na ausência do CLI, o fallback cru).

---

## 9. Como adicionar um agent novo `[MOLDE]`

1. **Crie a persona** em `packages/cli/templates/claude/personas/<novo-role>.md`
   com o frontmatter canônico (`name`, `description`, `tools`,
   `senescal_version`, `agent_revision`).
2. **Registre o papel** no registry de atores (`src/lib/roles.mjs`) — se
   precisar de view próprio no packet, adicione entrada em `ROLE_VIEWS` via
   `project(resolveRoles(), ['view'])` (`src/lib/context/render.mjs`).
3. **Registre no roster** (`src/lib/roster.mjs`) — define `claudeAgent`
   (mapeamento agent file → papel) e `color`.
4. **Opcional — persona** no projeto consumidor
   (`.senescal/agents.json` → `personas.<novo-role>`; `config.json:agents.personas`
   é fallback depreciado).
5. **Provisione**: `senescal setup run claude` renderiza a persona em
   `.claude/agents/` (default sobrescreve; `--preserve-existing` pula) e gera índices.
6. **Valide**: `senescal agent check persona <novo-role>` deve retornar a
   persona (ou o fallback de ator genérico).

Agent novo sem `agent_revision` no frontmatter fica sem o carimbo de revisão
no render — o gate de release (`agents-sync`) compara `versão#revisão` entre
template e instalado e não detecta staleness de quem não declara. Sempre declare.

---

## 10. Como isso se replica `[MOLDE]`

O desenho é reutilizável em qualquer repo que adotar a convenção:

- **Personas** em `«packages/cli/templates/claude/personas/»` — fonte de
  verdade versionada com o CLI; renderizam em `.claude/agents/`.
- **Ativos** em `.claude/agents/` — provisionados pelo `setup run claude`,
  com tokens substituídos.
- **Identidades** em `.senescal/agents.json` (`personas`) — fonte primária
  versionada; conteúdo real sempre do projeto consumidor, nunca do núcleo do CLI.
  (`config.json:agents.personas` é fallback depreciado.)
- **Packet** via `check packet <N> --role <papel>` — recorte determinístico
  por papel, fonte externa (GitHub), fallback cru.
- **Handoff mínimo** (`#N + papel + task`) — princípio independente de CLI.

Se outro repo quiser substituir os agents canônicos (ex.: trocar
`github-implementor` por `go-implementor`), basta adicionar o template no
mesmo diretório, registrar no roster/roles, e apontar o `claudeAgent` do
papel pro nome do novo agent — o resto do fluxo (packet, handoff, persona)
continua igual.

---

## Fontes canônicas

| Tópico | Arquivo |
|---|---|
| Contrato de agent (exemplo) | `packages/cli/templates/claude/personas/github-implementor.md` (renderiza em `.claude/agents/github-implementor.md`) |
| Recorte por papel | `src/lib/context/render.mjs` (`ROLE_VIEWS`, `renderForRole`) |
| Montagem do packet | `src/github/check/packet.mjs` |
| Personas (fonte de verdade) | `src/lib/agents-registry.mjs` (`.senescal/agents.json#personas`; config.json fallback depreciado) + `src/lib/personas.mjs` |
| Provisionamento | `src/setup/run/claude.mjs` |
| Roster (mapeamento agent ↔ papel) | `src/lib/roster.mjs` |
| Registry de papéis | `src/lib/roles.mjs` |
| Renderização das personas | `src/setup/lib/personas-renderer.mjs` (`renderPersonas` → `.claude/agents/`) |
| Skill vs agent | `packages/cli/templates/claude/skills/senescal-orchestrator.md` |
