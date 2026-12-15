# Personas nomeadas & versionamento de agents

Doc canônica (fonte única) de **quem é cada agente** e **como saber que um agente/CLI foi atualizado**. Reconcilia: `agents.personas` no config, `agent check persona/roster`, o frontmatter de versão dos agents e o instalador `setup run claude`.

## 1. Roster — pessoa ↔ função

Cada papel do pipeline tem uma **persona nomeada** (Nome Sobrenome + função). Referimo-nos ao agente por **"Nome Sobrenome (Função)"**, não pelo rótulo técnico. O nome é **CLI-agnóstico** (mesma pessoa no Claude e no Kimi); só muda a ferramenta de spawn — o modelo é herdado da sessão (sem pin por papel).

| Nome (editável) | Função | `group` | `claudeAgent` | Kimi |
|---|---|---|---|---|
| **Otto Rios** | Orquestrador | `orchestrator` | `senescal-orchestrator` | plan |
| **Ada Prado** | Planejadora | `planner` | `spec-planner` | plan |
| **Bruno Teixeira** | Implementador (código) | `implementor` | `github-implementor` | coder |
| **Clara Nunes** | Implementadora (conteúdo) | `implementor` | `content-implementor` | coder |
| **Rita Salles** | Revisora (código) | `reviewer` | `pr-reviewer` | review |
| **Ravi Costa** | Revisor (SEO/conteúdo) | `reviewer` | `seo-content-reviewer` | review |

> Os nomes são placeholders memoráveis — troque pelos reais. A **fonte de verdade em runtime** é `agents.personas` no `.senescal/config.json`; resolva com `senescal agent check persona <role>` e assine comentários/commits com a identidade retornada.

> **Neste repo (dogfood):** a fonte real das personas é `.senescal/agents.json` (migrado
> de `config.json` pelo commit `f8fa565`, ver `agent-comms/f1`) — a tabela acima é o exemplo
> genérico do template. Rode `senescal agent check roster` para o valor efetivo.

## 2. Modo de ativação

- **Leve (memorável):** persona só com `name` + `title`. Serve para referência e para assinar comentários (`sync comment/review --role <papel>`). Não exige conta GitHub.
- **Completo (contas reais):** + `githubLogin` + `tokenEnv`. Commits/reviews saem assinados por pessoas distintas (contas GitHub próprias). É o modo que a infra v0.8.0 já suporta.

⚠️ **Nunca** preencha `agents.personas` com placeholder-texto: um objeto com `group` **ativa** a classificação e um commit poderia sair assinado com o literal errado. Só preencha com dados REAIS. Enquanto `{}`, tudo roda no papel legado único (comportamento atual).

### Shape por persona (config `agents.personas`)

```jsonc
"github-implementor": {
  "name": "Bruno Teixeira",           // obrigatório
  "title": "Implementador",            // função legível
  "group": "implementor",              // orchestrator | planner | implementor | reviewer
  "claudeAgent": "github-implementor", // subagent_type no Claude Code
  "voice": "objetivo, direto",         // tom de commits/comentários (opcional)
  "githubLogin": "<login-real>",       // MODO COMPLETO: conta própria (colaboradora, permissão Write)
  "tokenEnv": "GH_TOKEN_BRUNO",        // MODO COMPLETO: env var do PAT dessa conta
  "email": "<email>",                  // opcional
  "provider": "zai",                   // INERTE hoje: sem leitor no código e sem warning (ver providers.md § Gate do Modo A)
  "model": "glm-4.7"                   // INERTE hoje: não é estampado no frontmatter (ver providers.md § Estampagem física)
}
```

> `provider`/`model` acima são legado inerte: nenhum código os lê —
> o upstream da sessão vem do `ANTHROPIC_BASE_URL` vigente (CCR externo) e
> nenhum papel pina modelo (todos herdam o da sessão). Ver `providers.md`
> § Gate do Modo A e § Estampagem física.

### Checklist do modo Completo (por persona)

1. Criar conta GitHub própria (com foto e bio) e adicioná-la como **colaboradora com permissão Write** no repo.
2. Gerar um **PAT** dessa conta e exportá-lo na env var de `tokenEnv`.
3. Preencher o objeto no `agents.personas` (campos obrigatórios: `name`, `githubLogin`, `tokenEnv`).
4. Validar: `senescal setup check personas`.

## 3. Versionamento dos agents (nunca no nome)

Cada agent template carrega no **frontmatter** (invisível à IA, não polui o system prompt):

```yaml
senescal_version: {{SENESCAL_VERSION}}   # carimbado no install a partir do package.json (ex.: 0.8.0)
agent_revision: 1                            # bump quando o PROMPT daquele agent muda
```

- `senescal_version` = versão do sistema; `agent_revision` = revisão do prompt daquele agent específico (granularidade fina).
- No `setup run claude`, `{{SENESCAL_VERSION}}` é substituído pela versão do pacote.
- Por padrão, `setup run claude` **atualiza automaticamente** (força real): sobrescreve os arquivos instalados a partir dos templates; use `--preserve-existing` para pular arquivos já presentes (e comparar instalado × template, listando os agents desatualizados, `instalado ≠ template`). Resolve o congelamento em que templates evoluíam mas as cópias instaladas ficavam velhas silenciosamente.

**Ao editar o prompt de um agent:** bumpe o `agent_revision` no template. Assim os projetos que já o instalaram são avisados que há uma atualização.

## 3bis. Versionamento das skills

As skills em `templates/claude/skills/*.md` seguem a **mesma regra** dos agents: o frontmatter carrega `senescal_version: {{SENESCAL_VERSION}}` e `agent_revision: <N>`, lidos pelo mesmo parser (`frontmatterVersion` em `src/lib/agent-versioning.mjs`).

- `senescal_version` é **carimbado pelo token** `{{SENESCAL_VERSION}}` no `setup run claude` (a partir do `package.json` do CLI) — nunca escreva a versão literal no template.
- `agent_revision` é **seu**: bumpe (ex.: `1` → `2`) a cada alteração substantiva do corpo ou da description da skill, no template. É esse bump que faz o instalador reportar a cópia instalada como desatualizada (`instalado ≠ template`) quando roda com `--preserve-existing`.
- ⚠️ **Caveat do overwrite-default:** sem `--preserve-existing`, o `setup run claude` **sobrescreve** os arquivos instalados a partir dos templates por padrão — customização local numa cópia instalada (ex.: um ajuste feito direto em `.claude/skills/`) é apagada em silêncio. Edite o template, não a cópia; use `--preserve-existing` quando quiser só o relatório de staleness.

## 4. Kimi ↔ Claude

A persona (nome + função) é a mesma; muda só o spawn (o modelo é herdado da sessão):

| Persona | Claude Code | Kimi Code |
|---|---|---|
| Ada Prado (planejar) | `spec-planner` | `plan` |
| Bruno Teixeira / Clara Nunes (implementar) | `github-implementor` / `content-implementor` | `coder` |
| Rita Salles / Ravi Costa (revisar) | `pr-reviewer` / `seo-content-reviewer` | `review` |
| Otto Rios (orquestrar) | `senescal-orchestrator` | orquestração equivalente |

## 5. Provider/modelo por papel (hoje inertes)

`provider`/`model` da persona são **inertes** hoje (ver shape acima): `persona.provider` não tem leitor nem warning, `persona.model` não é estampado, e `agents.defaultProvider`/`agents.providers` também não têm leitor — o upstream da sessão é o do `ANTHROPIC_BASE_URL` vigente (CCR externo, detecção em `src/agent/lib/session-registry.mjs`) e todo papel herda o modelo da sessão. A fonte de verdade dos providers e o modo A (um endpoint por sessão, modelos distintos por subagente) estão em [`docs/providers.md`](./providers.md) — ver em especial "Gate do Modo A" e "Estampagem física" daquele doc.
