# agent-pipeline/f1 — Identidade nomeada & fonte única (roster)

> **Milestone doc** — fonte de verdade da fase. Descrição executável: objetivo, EARS,
> sub-issues com ordem/dependências e Definition of Done. Convenção: `<feature>/f<N> — <título>`.
> Feature: `agent-pipeline` · Prefixo EARS: `AP` · Modelos: fable planeja → sonnet implementa → opus revisa.
>
> _Revisado após parecer do spec-planner (fable): split núcleo↔config, AP-002 só-cor, TG-03 ampliado,
> gate corrigido, piloto na mudança. Ver seção **Decisões**._

## Objetivo

Dar a cada fase do pipeline uma **identidade nomeada e colorida** (persona), de modo que a **cor** apareça no chip do subagente no frontend do Claude e o **nome** assine commits/comentários — com cada atributo tendo **um único dono**, sem duplicação e sem risco de divergência. É a fundação que as fases seguintes (Testes, Qualidade, Paralelismo) assumem como dada.

**Escopo de f1:** cor estampada no `.md` + nome assinando comentários. **Fora de f1 (→ f4):** autoria git de commits por persona e `label:` nos workflows.

## Onde cada atributo mora (o princípio central desta fase)

O prismanage é um **CLI publicado** (`@prismanage/cli`) — o núcleo não pode conhecer nomes reais (invariante de `lib/personas.mjs:5-9`: *"PERSONAS_DEFAULT é sempre `{}`"*). Logo a identidade se parte em duas camadas, cada atributo com **um dono**:

| Atributo | Dono | Arquivo | Por quê |
|---|---|---|---|
| **cor**, **claudeAgent**, **kind** | núcleo (genérico, shippable) | `packages/cli/src/lib/roster.mjs` *(criar)* | igual em todo install (planner=cyan) — sem nome, não fere o invariante |
| **modelo** | núcleo (já existe) | `packages/cli/src/github/lib/actors.mjs` | `ACTORS` já é a fonte única papel→modelo; roster **não** duplica |
| **nome**, **voz** | projeto (override camada 3) | `.prismanage/config.json` › `agents.personas` | específico deste repo — é onde o design já coloca nomes |

## As 6 personas (deste repo)

| Fase | Papel (`role`) | `claudeAgent` (`.md`) | Modelo (`actors`) | Cor (`roster`) | Nome (`config`) | Voz (`config`) |
|---|---|---|---|---|---|---|
| Orquestração | `orquestrador` | prismanage-orchestrator | fable | 🔵 blue | **Otto Rios** | sereno e diretivo; coordena sem microgerenciar |
| Planejamento | `spec-planner` | spec-planner | fable | 🔷 cyan | **Matheus Almeida** | preciso e arquitetural; decide para que ninguém abaixo precise decidir |
| Testes (Dev) | `test-author` | test-author *(f2)* | sonnet *(f2)* | 🟠 orange | **Caio Fontes** | cético e minucioso; escreve o teste que o código ainda não passa |
| Implementação | `implementor` | github-implementor | sonnet | 🟣 purple | **Bruno Teixeira** | objetivo e direto; executa à risca e para na ambiguidade |
| Revisão | `pr-reviewer` | pr-reviewer | opus | 🔴 red | **Ravi Salles** | crítico e afiado; assume que há bug até provar o contrário |
| Qualidade | `quality-gate` | *(nó `sh()`, f3)* | — (`kind: gate`) | 🟢 green | **Gil Moraes** | determinístico e impessoal; só pergunta se os fatos passaram |

> **Única mudança de cor vs. hoje:** Revisão **roxo → vermelho**, desfazendo a colisão (`github-implementor.md:12` e `pr-reviewer.md:12` são ambos `purple` hoje). `test-author`/`quality-gate` entram no roster como identidade já em f1 (cor + claudeAgent + kind); seus artefatos executáveis (o `.md`, a entrada de modelo em `actors`, o nó `sh()`) nascem em f2/f3.

## Requisitos EARS

- **AP-001** — O sistema deve declarar **cor + `claudeAgent` + `kind`** de cada papel em uma fonte única de **núcleo** (`packages/cli/src/lib/roster.mjs`), camada 0, **sem nomes nem credenciais** (preservando o invariante `PERSONAS_DEFAULT = {}`). O roster **não** declara modelo (permanece em `actors.mjs`) nem nome/voz (permanecem em `agents.personas`).
- **AP-002** — QUANDO o instalador roda (`setup run claude`), o sistema deve **estampar `color`** no frontmatter dos agents `.md` a partir do roster (mesmo mecanismo de `applyTokens`/`{{PRISMANAGE_VERSION}}`), casando template↔roster por `claudeAgent`. O `name:` do `.md` **não** é tocado (é o slug de spawn — ver Decisão 2).
- **AP-003** — O sistema deve **expor a `color`** (além de nome/voz quando houver persona) em `agent check persona` e `agent check roster`.
- **AP-004** — SE uma persona tem `name` mas **não** declara `tokenEnv`, então em **todos** os pontos de consumo (`sync comment`, `sync review`, `setup check tokens`, `agent check persona`) o sistema deve tratá-la como **persona leve válida**: assinar pelo nome com a identidade `gh auth` do dono, **sem lançar** e **sem reportar campo faltante**.
- **AP-005** — SE uma persona **declara** `tokenEnv` mas a env var está ausente, o sistema deve falhar **fail-loud** — nunca postar silenciosamente com a identidade do dono.
- **AP-006** — O sistema deve garantir **cores distintas** entre as entradas do roster (papéis com `kind` `llm`/`gate`; `humano` não é persona e não tem cor).
- **AP-007** — QUANDO `agents.personas` está vazio (`{}`), o sistema deve manter o **comportamento legado de papel único** (backward-compat total): o roster define cores/claudeAgent, mas nenhuma assinatura por nome é ativada.
- **AP-008** — QUANDO `setup run claude` roda, o sistema deve **listar as cópias `.md` cuja `color` diverge do roster** (mesmo sem `--overwrite`), análogo ao staleness de versão já existente.

## Sub-issues (ordem de execução)

| # | Task group | Depende de | EARS | Arquivos (paths completos) |
|---|---|---|---|---|
| **TG-01** | `roster.mjs` — mapa canônico de núcleo `role → { color, claudeAgent, kind }` (6 entradas literais, sem nomes) + decisão actors↔roster + teste | — | AP-001, AP-006 | criar `packages/cli/src/lib/roster.mjs`; teste `packages/cli/test/roster.test.mjs` |
| **TG-02** | Expor `color` em `check persona` e `check roster` (ler do roster; `github_login: null` explícito quando ausente) | TG-01 | AP-003 | `packages/cli/src/agent/check/persona.mjs`, `packages/cli/src/agent/check/roster.mjs` |
| **TG-03** | Consertar o modo-leve em **todos os 5 pontos de consumo**: assinar pelo nome sem exigir conta GitHub; só validar `tokenEnv` quando declarado | — | AP-004, AP-005 | `packages/cli/src/lib/personas.mjs`, `packages/cli/src/github/lib/github.mjs`, `packages/cli/src/lib/tokens.mjs`, `packages/cli/src/setup/check/personas.mjs`, `packages/cli/src/agent/check/persona.mjs` + suítes |
| **TG-04** | Instalador estampa `color` no `.md` a partir do roster + relatório de divergência de cor; **remover `color:` hardcodado dos templates** | TG-01 | AP-002, AP-008 | `packages/cli/src/setup/run/claude.mjs`, `packages/cli/templates/claude/agents/*.md` |
| **TG-05** | Preencher `agents.personas` (leve: `name`+`voice`, **sem `group`**) com as 6 personas + validação final backward-compat | TG-02, TG-03, TG-04 | AP-007 | `.prismanage/config.json` |

**AP-006 mora no TG-01/TG-04**, não no TG-05: a colisão de cor morre quando o template do `pr-reviewer` perde o `purple` hardcodado (TG-04) e o roster diz `red` (TG-01) — não é tarefa de config.

**Piloto de validação (ao fim do TG-04):** provar que o **pipeline de estampagem existe** validando a *mudança*, não um valor que já está certo. Remover `color:` do template do `pr-reviewer`, rodar `setup run claude --overwrite` e confirmar que `.claude/agents/pr-reviewer.md` recebe `color: red` **do roster**. Validar cyan no Matheus não prova nada (já é cyan hoje). A validação de **nome/assinatura** (`sync comment --role spec-planner` mostrando "Matheus Almeida") acontece no TG-05, quando o config é preenchido.

## Definition of Done

- [ ] `roster.mjs` é o único dono de `color`/`claudeAgent`/`kind`; **nenhuma cor hardcodada** em `.md`/templates; **nenhum nome** no núcleo. → AP-001
- [ ] `actors.mjs` permanece o único dono de modelo (roster não duplica). → AP-001
- [ ] `setup run claude` estampa `color` no `.md` e **lista divergências de cor** instalado × roster. → AP-002, AP-008
- [ ] `check persona <role>` retorna `color`; `check roster` lista a cor de cada papel. → AP-003
- [ ] Persona **leve** (nome sem `tokenEnv`): `sync comment`/`sync review` assinam pelo nome sem lançar **e** `setup check tokens` **passa** (não reporta campo faltante). → AP-004
- [ ] Persona com `tokenEnv` declarado-mas-ausente: **falha fail-loud**. → AP-005
- [ ] As cores das entradas do roster são distintas (Revisão vermelho). → AP-006
- [ ] Com `agents.personas: {}`, todo o comportamento legado permanece idêntico (nenhum teste existente quebra). → AP-007
- [ ] Piloto: `pr-reviewer.md` recebe `color: red` do roster após reinstalação. → AP-002
- [ ] Gates verdes: `pnpm --filter prismanage test` · `node --test` das suítes tocadas.

## Roadmap das fases seguintes (contexto — fora do escopo de f1)

| Fase | Título | Entrega central |
|---|---|---|
| **f1** | Identidade nomeada & fonte única *(este doc)* | roster (cor/claudeAgent/kind) → estampa `.md`; nomes em config assinam; modo-leve funcional |
| f2 | Fase Testes (Dev) | agente `test-author` (Caio) + entrada `test-author: sonnet` em `actors`; `check red`; **teste como contrato travado** (implementor não edita testes; `git diff T..HEAD` vazio) |
| f3 | Fase Qualidade determinística | nó `quality-gate` (Gil) em `sh()`; split **Revisão (opus) ∥ Qualidade (determinística)**, merge exige `approve` E gates verdes |
| f4 | Paralelismo, commits & unificação | ondas topológicas (issues independentes em worktrees paralelas); **autoria git por persona + `label:` nos workflows**; workflows usam `agentType` (fim das versões divergentes de implement/review); correção dos bugs verificados (`agent-task` lint path morto, `review-open-prs` filtro `refactor/` que ignora `feat/`/`agent/`/`docs/`) |

## Decisões

1. **Split núcleo↔config (cada atributo tem um dono).** Nomes reais no núcleo publicado dariam *o nosso time* a todo projeto que instalasse o prismanage e violariam `personas.mjs:5-9`. Então: núcleo `roster.mjs` = cor/claudeAgent/kind (genérico); `actors.mjs` = modelo (já existe, não duplicar); `agents.personas` do config = nome/voz (deste repo). Resolve o conflito AP-001×AP-007: com `personas: {}`, o roster ainda colore, mas nenhuma assinatura por nome é ativada — o "legado" é *sem nomes*, não *sem cor*.
2. **Estampa-se `color`, nunca `name`.** O chip do subagente no Claude Code mostra o `name:` do frontmatter, que é o **slug de spawn** (`spec-planner`), referenciado por código (`agentType: 'spec-planner'`). Trocá-lo por "Matheus Almeida" quebraria o spawn. Portanto o chip mostra **slug + cor**; o nome aparece só na assinatura (config) e, em f4, nos `label:` dos workflows — **não no chip**.
3. **`docs/milestones/` como local do milestone doc.** A convenção `specs.root` é `docs/especificacoes/` (núcleo com `tasks/status/context`), mas a direção *specs-as-milestones* (`docs/design/specs-as-milestones.md`) move a fonte para a **descrição do milestone no GitHub**, deixando docs enxuto. Este arquivo é a **cópia humana** dessa descrição (o próprio `github check context` emite pointers `docs/milestones/<slug>.md`). Quando virar milestone real, a descrição é gerada daqui; `decisions.md` que sobreviver à fase migra para `docs/especificacoes/agent-pipeline/decisions.md`.
4. **`test-author` é `.md` próprio, não um modo do implementor** (f2). Fundir destrói o invariante de independência do TDD (quem escreve o teste não pode ser quem o faz passar).
5. **Cobertura de consumidores no TG-03.** O trio `name/githubLogin/tokenEnv` é validado em 5 pontos, não 2 (`personas.mjs`, `github.mjs`, `tokens.mjs`, `setup/check/personas.mjs`, `agent/check/persona.mjs`). Uma persona leve válida hoje faria `setup check tokens` **falhar** — corrigir a unidade sem os consumidores deixaria o preflight declarando o projeto quebrado (lição de cobertura de gates do repo).
