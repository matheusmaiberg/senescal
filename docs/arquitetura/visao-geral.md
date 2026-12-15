# Visão geral

> **Entry-point canônico da arquitetura.** Leia este documento antes de qualquer
> outro em `docs/arquitetura/`. Se você é agente novo (ou humano novo) no
> repositório, este doc te dá o mapa.
>
> **Replicação:** este documento é **molde + valores específicos**. As seções
> marcadas `[MOLDE]` são reutilizáveis por outros repositórios que adotarem a
> convenção — basta substituir os valores entre `«…»`. As seções marcadas
> `[ESPECÍFICO]` descrevem o senescal em si; outros repos as reescrevem com
> os próprios domínios/caminhos/contratos.

---

## 1. O que é `[MOLDE]`

Um **sistema de coordenação** entre humanos, agentes de IA e o repositório que
eles tocam juntos. Não é um framework, não é um SaaS — é um **CLI + conjunto de
convenções** que:

1. **Dá contexto** à IA antes de ela tocar código (specs, regras, contratos).
2. **Isola sessões** paralelas de IA em worktrees independentes, evitando
   que uma apague o trabalho da outra.
3. **Automatiza o fluxo** de issue → branch → implementação → PR → revisão →
   merge em comandos determinísticos.
4. **Protege invariantes** do repositório (branch base, formato de commit,
   staging por arquivo, push via comando próprio) via hooks e guards.

O valor não está em "fazer o que o `git`/`gh` já fazem" — está em **tornar o
repositório legível e operável por agentes** sem que eles precisem carregar o
contexto inteiro na cabeça.

---

## 2. Para que serve `[MOLDE]`

Casos de uso que justificam a existência do sistema:

| Problema | Sem o sistema | Com o sistema |
|---|---|---|
| IA não conhece as regras do projeto | Chuta padrão errado; humano corrige | Lê specs + contratos antes de implementar |
| 2+ agentes editam o mesmo working dir | Um apaga o trabalho do outro | Cada agente em worktree isolada; radar de colisão |
| Issues/PRs/milestones viram bagunça | Sem ordem, sem rastreabilidade | Fila topológica com dependências; estados como label |
| Código de produção nasce de agente não-revisado | Bug chega na master | Revisor dedicado bloqueia bug + violação de arquitetura |
| humano perde tempo em mecânica (push, PR, sync) | 15 min/ação | 1 comando determinístico |

---

## 3. Camadas do código `[ESPECÍFICO — senescal]`

Repositório é monorepo; o pacote executável é `packages/cli/`. Dentro dele,
`src/` organiza-se em **três níveis**:

### 3.1 Núcleo (motor)

| Pasta | Responsabilidade | Arquivo-canônico |
|---|---|---|
| `src/_engine/` | Routing por file-system, descoberta de plugins, orquestração de ações, resolução de raiz | `_engine/discover.mjs` ("o arquivo existir é o registro") |
| `src/_templates/` | Moldes de código para **criar plugin novo** — copiar para `src/<domain>/<action>/<nome>.mjs` (`check`/`make`/`run`/`sync`); não provisiona agentes/hooks (isso é `setup run claude`) | `_templates/sync.mjs` |
| `bin/senescal.mjs` | Entry-point CLI; roteamento `domain/action/subcommand`; seta `SENESCAL_ROOT` | — |

### 3.2 Bibliotecas compartilhadas

| Pasta | Responsabilidade |
|---|---|
| `src/lib/` | Utilidades sem domínio: cache, cores, context-pointers, env-loader, fs, run, validation, yaml, wrangler |
| `src/config/` | Carregamento e merge do `.senescal/config.json` |
| `src/factories/` | Geração determinística de artefatos (audit, llms, robots) |
| `src/utils/` | Helpers de uso amplo (arg-parsing etc.) |

### 3.3 Domínios (cada um é um "mini-sistema")

Cada domínio segue a convenção `<domain>/<action>/<subcommand>.mjs` — o
file-system routing do `_engine/discover.mjs` transforma isso em comando CLI.

| Domínio | Responsabilidade |
|---|---|
| `agent/` | Gestão de agentes/worktrees: `guard/here`, `check/list`, `check/persona`, `sync/merge`, `sync/start`, state de sessão |
| `build/` | Build do app consumidor: `check/*` (api-json, schemas-jsonld, sitemap), `make/*`, `run/*` (cloudflare, full, prerender) |
| `content/` | Validação de conteúdo: frontmatter, duplicate-slugs, encoding, images-size, internal-links, translations |
| `docs/` | Scaffold de specs (`docs/make/spec`) |
| `functions/` | Checks estruturais de functions |
| `github/` | Integração com GitHub via `gh`: `check/*` (board, branches, cycle, milestone, plan, pr-issues, reviews), `sync/*` (milestone, subtasks, comment, update-desc, on-pr-open) |
| `release/` | Pipeline de release: contracts, conventional, pipeline, registry, targets/npm |
| `setup/` | Setup e pré-checks: `check/*` (cli, cloudflare, coolify, env, github, tokens) |
| `tools/` | Ferramentas auxiliares (ex.: `make flaw` para o inventário de falhas) |
| `wrangler/` | Wrangler/Cloudflare: `check/status`, `run/dev`, `sync/deploy` |

**Convenção de actions** (o nome da pasta intermediária **é** o contrato):
`check` (read-only), `make` (cria artefato), `sync` (sincroniza estado), `run`
(executa processo), `list` (enumera), `create`, `guard` (protege invariante) e
`phase` (fases da sessão do agente) — 8 no total. Fonte única: `_engine/actions.mjs`.

---

## 4. Princípios canônicos `[MOLDE]`

Quatro invariantes de arquitetura. Todo agente deve respeitá-los; todo revisor
deve cobrá-los. Detalhes em `docs/arquitetura/principios/*`.

1. **Funcional, sem classes.** Port = `@typedef` JSDoc + função `assert*`.
   Adapter = módulo. Wiring = factory function, nunca `new Service(...)`.
   *(Fonte: `packages/cli/docs/desacoplamento-pragmatico.md` §2)*
2. **File-system routing é o registro.** Um comando existe porque o arquivo
   `src/<domain>/<action>/<subcommand>.mjs` existe. Zero registro manual, zero
   factory tree central. *(Fonte: `_engine/discover.mjs`)*
3. **Port & Adapter funcional.** Só duas camadas quando há I/O real a isolar:
   `ports/` (contrato) e `adapters/` (implementação). Comandos read-only
   continuam arquivo único. *(Fonte: `desacoplamento-pragmatico.md` §2)*
4. **Handoff por interface, não por paste.** DTOs enxutos na fronteira;
   ponteiros para o contrato, não código colado no prompt. Um agente que
   precisa saber "o que o GitHub expõe" carrega o **port**, não o facade.

---

## 5. Fronteiras de propriedade `[MOLDE]`

Três diretórios, cada um com **dono e gatilho claros**. A ambiguidade aqui
gera worktrees órfãs e estado espalhado — a cura é desambiguar, não unificar.

| Diretório | Dono | Gatilho | Versionado? |
|---|---|---|---|
| `.claude/` | Harness do Claude Code | Sessão Claude / `setup run claude` (templates) | Sim — versionado tracked; só locais gitignored via `.claude/.gitignore` interno |
| `.senescal/` | O sistema de coordenação | `setup` / execução dos comandos | Config sim; estado efêmero não |
| `worktrees/` | O sistema (multi-CLI manual) | `agent sync start <nome>` | Não (gitignored) |

**Regra-resumo:**
- **1 escritor por working dir.** Nunca editar/commitar no dir principal compartilhado.
- **Dir principal = master-fixo** (detached no topo de `master`; nenhuma worktree
  segura o ref → merges de agente sempre fazem fast-forward).
- **Trabalho de agente de sessão → worktree SDK** (`.claude/worktrees/`, ciclo
  automático). **Multi-CLI sem SDK → `worktrees/<nome>`** (ciclo manual).
- **Config → commita; estado → não.**

Detalhes em `docs/arquitetura/camadas/fronteiras-de-propriedade.md`.

---

## 6. Como esta árvore de docs se organiza `[MOLDE]`

Cada eixo responde a **uma pergunta** que um agente (ou humano) faz antes de
tocar código:

| Eixo | Pergunta que responde | Quem carrega |
|---|---|---|
| `visao-geral.md` (este doc) | "O que é esse repo e por onde começo?" | Todo agente na 1ª sessão |
| `principios/` | "Quais invariantes nunca quebro?" | Implementor + revisor |
| `camadas/` | "Onde fica o que eu quero mudar?" | Implementor (específico ao domínio) |
| `sistemas/` | "Como funciona X (plugin, hook, agent, config, integration)?" | Implementor + spec-planner |
| `contratos/` | "Qual o formato exato que o código espera na fronteira?" | Implementor + revisor (gate) |

**Princípio de carga mínima:** cada agente carrega só a pasta relevante.
`test-author` lê `qualidade/testes.md` (quando existir). `github-implementor`
lê `principios/*` + `sistemas/<domínio>.md`. `pr-reviewer` carrega tudo — é o
guardião dos invariantes.

---

## 7. Invariantes (o que NUNCA mudar) `[MOLDE]`

Estes valem para este repo e devem valer para qualquer repo que adotar a
convenção. Quebrar qualquer um deles exige doc de decisão architektural
(`docs/design/`) e atualização desta tabela.

| Invariante | Motivo |
|---|---|
| Branch de integração = `master` (não `main`) | Convenção do ecossistema deste repo |
| `git add` sempre por arquivo específico | Evita incluir `.env`, binários, trabalho alheio |
| Nunca `git push` / `gh pr create` / `gh issue create` direto | Comandos do sistema são os únicos que passam pelos guards |
| Merge normal, nunca squash | Política do repo; preserva histórico do agente |
| Nunca `--no-verify` em commits | Hooks de pre-commit devem passar; investigar causa raiz |
| File-system routing é o registro | Zero factory tree; o arquivo existir é o registro |
| Funcional, sem classes novas | Repo usa `@typedef` + factory, não OOP |
| Config versionada; estado efêmero não | Separação clara do que é histórico vs máquina |
| 1 escritor por working dir | Evita colisão entre agentes/sessões paralelas |

---

## 8. Pontos de entrada (por onde começar a ler o código) `[ESPECÍFICO — senescal]`

Depende da pergunta:

| Você quer entender… | Comece por… |
|---|---|
| Como um comando CLI vira função | `bin/senescal.mjs` → `_engine/discover.mjs` |
| Como um plugin é descoberto e listado | `_engine/discover.mjs` + `_engine/list.mjs` |
| Como o root do projeto é resolvido | `_engine/root.mjs` (precedência: env → config walk-up → git toplevel → fallback) |
| Como o config é carregado e mergeado | `src/config/index.mjs` + `src/lib/manage-config.mjs` |
| Como a integração com GitHub funciona | `src/github/lib/transport/graphql.mjs` + `src/github/lib/mutations.mjs` |
| Como worktrees são criadas e mergeadas | `src/agent/lib/worktree.mjs` + `src/agent/sync/merge.mjs` |
| Como um agente recebe contexto | `packages/cli/templates/claude/personas/github-implementor.md` (exemplo de contract; renderiza em `.claude/agents/`) |
| Como hooks bloqueiam comandos arriscados | `packages/cli/templates/claude/hooks/entry-points/run.mjs` + `rules/` (engine config-driven; ver `sistemas/hooks.md`) |
| Como o release é publicado | `src/release/lib/pipeline.mjs` + `src/release/lib/targets/npm.mjs` |

---

## 9. Próximo passo na leitura

Dependendo do seu papel:

- **Vai implementar código de produção?** Leia `principios/` + `sistemas/<domínio>.md` do domínio que vai tocar.
- **Vai revisar PR?** Leia `principios/` + `contratos/` + `camadas/fronteiras-de-propriedade.md`.
- **Vai planejar uma feature nova?** Leia `sistemas/` inteiro + `packages/cli/docs/desacoplamento-pragmatico.md`.
- **Só quer navegar o repo?** Você já está no mapa. Use a seção 8 como bússola.

---

## 10. Notas de replicação `[MOLDE]`

Para adaptar este documento a outro repositório:

1. **Substitua valores entre `«…»** nos campos marcados `[ESPECÍFICO]`.**
   As seções marcadas `[MOLDE]` podem ser copiadas integramente — só ajuste
   exemplos se o repo tiver convenção diferente (ex.: branch `main` em vez de
   `master`).
2. **Mantenha a estrutura de 5 eixos** (`visao-geral` + `principios` +
   `camadas` + `sistemas` + `contratos`). Cada eixo responde uma pergunta
   distinta; remover um eixo deixa uma pergunta sem resposta.
3. **Os links internos usam paths relativos a partir da raiz do repo.** Ao
   replicar, preserve os paths ou atualize-os conforme a nova estrutura.
4. **A seção 3 (camadas do código) e a seção 8 (pontos de entrada) são as
   mais específicas** — são elas que você vai reescrever integralmente.
5. **A seção 7 (invariantes) é quase toda reaproveitável** — ajuste só o que
   a convenção do novo repo exigir diferente (branch, formato de commit etc.).
