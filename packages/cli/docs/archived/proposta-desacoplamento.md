> **⚠️ ARQUIVADO — visão maximalista (não é o plano ativo).**
> Este é o documento **original**, ambicioso e deliberadamente "overengineered" (Ports & Adapters completo, 5 camadas por módulo, Top 30). Foi **preservado de propósito** como referência de visão de longo prazo — não como o roteiro que será executado.
> O **plano ativo e executável** é a síntese pragmática em [`../desacoplamento-pragmatico.md`](../desacoplamento-pragmatico.md): ela adota o *diagnóstico* deste doc (isolar I/O atrás de contrato, handoff por interface) no *dialeto* do repo (funcional, `typedef+assert+factory`, sem classe) e corta a cerimônia que uma revisão crítico × defesa apontou.
> _Arquivado em 2026-07-19._

---

# Proposta de Desacoplamento Arquitetural (Ports & Adapters)

## 0. Padrões Arquiteturais e Recomendações (A Ferramenta Certa para o Trabalho Certo)

Para não cairmos no erro de super-engenharia (overengineering) ou de acoplamento indesejado, precisamos aplicar diferentes abordagens arquiteturais dependendo da complexidade do que está sendo construído. Abaixo estão as três formas principais que adotaremos, com suas recomendações de uso:

### 1. Ports and Adapters (Arquitetura Hexagonal / Clean Architecture)
- **O que é:** O domínio (regras de negócio) fica isolado no centro, sem conhecer o mundo externo. A comunicação com APIs, banco de dados ou CLI é feita através de "Ports" (interfaces/contratos) e "Adapters" (implementações concretas).
- **Quando usar (Recomendação):** Essencial para **core logic e fluxos complexos**. Exemplos: orquestração de subagentes, gerenciamento de estado de sessões (`session-control`), geração e consolidação de contexto (`context-sync`). Use quando a lógica precisa ser amplamente testável sem depender de serviços externos reais (usando mocks para os ports).

### 2. Vertical Slice Architecture (Arquitetura por Features)
- **O que é:** Em vez de dividir o código por camadas técnicas (todas as rotas juntas, todos os models juntos), agrupamos por *feature* (funcionalidade). Cada feature é um "corte vertical" e pode ter seu próprio roteador, lógica e acesso a dados isolados.
- **Quando usar (Recomendação):** Ideal para **comandos independentes do CLI** (plugins isolados) que não compartilham muito estado ou lógica complexa com o resto do sistema. Por exemplo, um comando `check/status` simples que só consulta a API do GitHub e imprime um resultado na tela. Cada comando é autossuficiente e fácil de modificar ou apagar.

### 3. Layered Architecture (Arquitetura em Camadas)
- **O que é:** Separação tradicional em camadas (Ex: Apresentação -> Regra de Negócio -> Acesso a Dados). O fluxo de dependência é unidirecional de cima para baixo.
- **Quando usar (Recomendação):** Bom para **operações de leitura simples (CRUDs básicos)** ou relatórios diretos. Se um comando apenas precisa ler um arquivo YAML e exibi-lo formatado na tela, não precisamos de Ports and Adapters; uma simples divisão entre "Apresentação (CLI)" e "Acesso a Dados (FS)" é suficiente.

---

## 1. Visão Geral e Motivação

O `prismanage` cresceu organicamente para orquestrar fluxos complexos, unindo GitHub, Claude Code, FileSystem local, e gestão de contexto determinístico para agentes de IA. Atualmente, a lógica de negócio (o "como o agente deve se comportar") se mistura com a infraestrutura (chamadas à API do GitHub, manipulação de shell, leitura de arquivos).

**Objetivos desta refatoração:**
1. **Inteligência Artificial Friendly:** Arquivos com limite estrito de **500 linhas**. Arquivos pequenos, coesos e focados em uma única responsabilidade reduzem a perda de contexto por LLMs.
2. **Desacoplamento Extremo (Ports and Adapters / Clean Architecture):** Separar o que é domínio (regras de sessão, workflows de agentes, autocompact) do que é infraestrutura (GitHub GraphQL, execução de comandos CLI do Claude, escrita em `.md`).
3. **Determinismo:** O projeto visa transformar operações não-determinísticas de IA em processos controlados, auditáveis e autoconfiguráveis. A arquitetura deve refletir essas garantias por meio de contratos claros (Ports).

---

## 2. Estrutura Proposta: Módulos por Domínio (Vertical Slices + Hexagonal)

A estrutura de diretórios passará do roteamento direto do CLI (ex: `src/<domain>/<action>`) para uma arquitetura modular. Em vez de termos pastas globais gigantes (`src/core/`, `src/adapters/`), agruparemos tudo **por domínio**. Cada domínio será autossuficiente e possuirá sua própria mini-arquitetura hexagonal.

Essa abordagem (Visão 01) é **altamente otimizada para Inteligência Artificial**, pois mantém todo o contexto de um assunto (ex: GitHub) no mesmo diretório, evitando que o agente precise pular entre pastas distantes.

```text
packages/cli/src/
├── modules/
│   ├── github/                 # Domínio: Gestão de Issues, PRs, Comments
│   │   ├── core/               # Regras e Entidades (Issue, PR, Comment)
│   │   ├── ports/              # Contratos que o Github precisa (API, FS local)
│   │   ├── adapters/           # Implementação real (GraphQL, REST, Git)
│   │   ├── application/        # Use Cases de GitHub
│   │   │   ├── SyncWorktree.mjs
│   │   │   └── AutoReview.mjs
│   │   └── delivery/           # CLI Commands específicos de GitHub
│   │
│   ├── agents/                 # Domínio: Orquestração do Claude e Subagentes
│   │   ├── core/               # Modelos (Manifest, Session)
│   │   ├── ports/              # Contratos (Claude CLI, LLM)
│   │   ├── adapters/           # Implementação (Claude Code Adapter)
│   │   ├── application/        # Use Cases de Agentes
│   │   │   ├── DelegateTask.mjs
│   │   │   └── HandleEvents.mjs
│   │   └── delivery/           # CLI Commands específicos de agentes
│   │
│   └── context/                # Domínio: Manipulação de Arquivos e Tokens
│       ├── core/               # Regras (Pointers, Summarization)
│       ├── ports/              # Contratos (FS)
│       ├── adapters/           # Implementação (Local FS)
│       ├── application/        # Use Cases de Contexto
│       │   ├── CompilePacket.mjs
│       │   └── Autocompact.mjs
│       └── delivery/           # CLI Commands específicos
│
└── shared/                     # Código comum partilhado entre módulos
    ├── ui/                     # Helpers de terminal (chalk, spinners)
    └── utils/                  # Funções puras utilitárias genéricas
```

---

## 3. Mapeamento da Camada de Aplicação (Por Módulo)

Nesta visão estendida, a camada de `application` não fica isolada do resto. Ela vive dentro de cada módulo, garantindo que as regras de orquestração estejam perfeitamente alinhadas com as entidades e adaptadores que manipulam.

### 3.1 Módulo `github` (Gestão de Código)
O foco deste módulo é falar com o GitHub e lidar com Git local.
- `modules/github/application/SyncWorktree.mjs`: Orquestra o download da Issue e a criação da worktree.
- `modules/github/application/CreateIssueFromSpec.mjs`: Lê uma spec e gera a Issue correspondente.
- `modules/github/application/AutoReview.mjs`: Pega um diff de PR e aciona o módulo de Agentes para review.

### 3.2 Módulo `agents` (Workflows e Claude)
Lida estritamente com o Claude Code e LLMs.
- `modules/agents/application/DelegateTask.mjs`: Inicia um subagente em um escopo restrito de arquivos.
- `modules/agents/application/SetupIntegration.mjs`: Configura as chaves e templates necessários.
- `modules/agents/application/HandleEvents.mjs`: Analisa stdout do Claude e intervém em caso de loops.

### 3.3 Módulo `context` (Automação e Compactação)
Módulo focado em performance de tokens e injeção de specs.
- `modules/context/application/CompilePacket.mjs`: Resolve todos os `-> próximo` e `.md` em um único packet.
- `modules/context/application/Autocompact.mjs`: Executa sumarizações ativas no histórico da issue.

---

## 4. O Padrão de Injeção de Dependências (Exemplo Prático Modular)

Ao dividirmos em módulos, o fluxo fica contido. A Injeção de Dependência injeta adaptadores locais do módulo ou de outros módulos através de portas bem definidas.

```javascript
// packages/cli/src/modules/agents/application/DelegateTask.mjs
export class DelegateTaskService {
  /**
   * @param {Object} deps 
   * @param {import('../ports/claude.port.mjs').ClaudePort} deps.claudeAdapter
   * @param {import('../../context/ports/fs.port.mjs').FSPort} deps.fsAdapter
   */
  constructor({ claudeAdapter, fsAdapter }) {
    this.claude = claudeAdapter;
    this.fs = fsAdapter; // Repare que podemos usar ports de outros módulos via injeção!
  }

  async execute(subagentRole, filePointers, taskDescription) {
    // 1. Valida ponteiros via FS do módulo vizinho (context)
    const validFiles = await this.fs.resolvePointers(filePointers);
    
    // 2. Monta o contexto restrito (Entidade do próprio módulo)
    const subagentContext = { role: subagentRole, allowedFiles: validFiles, taskDescription };
    
    // 3. Dispara a integração usando o adaptador injetado
    const result = await this.claude.runWorkflow(subagentContext);
    
    return result;
  }
}
```

---

## 5. Regras Arquiteturais AI-Friendly

1. **Limite de 500 linhas:** Se um Adapter ou UseCase se aproximar de 300 linhas, ele deve ser quebrado em classes auxiliares (ex: `GitHubGraphqlClient.mjs` e `GitHubRestClient.mjs`).
2. **Entradas e Saídas via DTOs (Data Transfer Objects):** Nunca passar respostas cruas do GitHub para o domínio. O Adapter do GitHub deve transformar a resposta em um objeto `Task` padrão do domínio.
3. **Nenhum Efeito Colateral no Domínio:** Todo e qualquer comando shell (`git push`, `gh issue view`), gravação no disco (`fs.writeFileSync`) ou chamada de rede, OBRIGATORIAMENTE acontece dentro da pasta `adapters/` de cada módulo.
4. **Isolamento de Prompts:** Prompts e system instructions não ficam hardcoded na lógica. Eles pertencem a uma camada de configuração ou templates (gerenciados pelo `fs.port`), garantindo o determinismo e auto-setup sem alterar código JavaScript.

## 6. Próximos Passos Sugeridos

1. Criar a estrutura base de módulos (ex: `src/modules/github/`, `src/modules/agents/`).
2. Mover as implementações legadas de `packages/cli/src/lib/` para os `adapters/` dos seus respectivos módulos (ex: `sh.mjs` para `shared/`, `github.mjs` para `modules/github/adapters/`).
3. Refatorar o roteador CLI em `packages/cli/bin/prismanage.mjs` e `src/_engine/` para montar a "Árvore de Dependências" (Factory) de cada módulo e injetar nos serviços de Application.
4. Migrar os comandos de `src/github/sync/` gradativamente para `modules/github/application/`.

---

## 7. Workflow de Implementação e Refatoração (Ciclo de Vida)

Para garantirmos que a transição ocorra de forma contínua, sem quebrar o ecossistema e aproveitando o modelo de agentes já em uso, a implementação deve seguir o fluxo nativo: `queue → playbook → worktree → implementar → gates → commit → PR → review → done`.

A estratégia envolve o **paralelismo temporário** (Strangler Fig Pattern): o fluxo antigo continuará rodando até que o fluxo novo seja testado, e os arquivos antigos são deletados de forma segura na última etapa. Faremos uso direto das personas recém-definidas em `personas-e-versionamento.md`.

### Passo a Passo da Implementação por Feature:

#### 1. Ada Prado (Planejadora / `spec-planner`)
- Analisa a feature a ser migrada (ex: migrar a lógica de `prismanage github sync start` e `prismanage github sync pr`).
- Escreve um documento de spec/playbook detalhado apontando exatamente:
  1. Quais `Ports` (contratos) devem ser criados/atualizados (ex: `src/modules/github/ports/`).
  2. Quais `Adapters` (implementações) serão criados (ex: `src/modules/github/adapters/`).
  3. Quais serviços de `Application` orquestrarão o fluxo (`src/modules/github/application/`).
  4. As alterações necessárias em `delivery/cli/router.mjs`.
  5. Quais arquivos legados em `src/<domain>/<action>/` deverão ser apagados ao final.

#### 2. Bruno Teixeira (Implementador / `github-implementor`)
- Inicia a worktree com o comando `prismanage agent sync start issue-N`.
- Implementa a arquitetura de **Módulos**, de baixo para cima:
  1. Cria/atualiza os contratos em `ports/` do módulo.
  2. Implementa os adaptadores em `adapters/`.
  3. Cria as entidades e domínios em `core/`.
  4. Monta o fluxo orquestrado em `application/`.
  5. Refatora o entrypoint da CLI ou cria um comando `delivery/` dentro do módulo para testes.
- Executa testes localmente. Se houver falhas, Bruno classifica o erro no `docs/agent-coordination/INDEX.md` e pede voto à Ada Prado (Planejadora) caso a arquitetura inicial se mostre inviável.

#### 3. Fase de "Exclusão Segura e Limpeza" (Bruno Teixeira)
Uma vez que os serviços da camada de Application cobrem perfeitamente a responsabilidade do plugin antigo (e os gates passam), o implementador **DEVE**:
1. Atualizar o roteador principal `prismanage.mjs` ou a `_engine` para apontar exclusivamente para o novo módulo.
2. **Deletar definitivamente** os arquivos legados (`src/<domain>/<action>/<subcommand>.mjs`) listados no playbook.
3. Se métodos de utilidade em `src/lib/` ficarem órfãos, apague-os. O código limpo não possui código morto.

#### 4. Rita Salles (Revisora / `pr-reviewer`) e Otto Rios (Orquestrador / `prismanage-orchestrator`)
- Bruno envia o PR (`prismanage github sync pr`).
- **Rita Salles (Revisora)** inspeciona o diff. O checklist arquitetural (além de lint/testes) agora inclui:
  - **Limite de 500 linhas:** Algum arquivo novo excede isso? (Rita deve exigir refatoração caso exceda).
  - **Isolamento de Side-Effects:** Algum serviço de `application` faz chamadas diretas a shell, rede, disco, ou `process.exit()`? (Devem estar contidos em Adapters).
  - **Modularidade:** O módulo vazou contexto não permitido ou importou adaptadores de outros módulos de forma errada (em vez de usar injeção)?
  - **Resíduos:** Sobraram arquivos legados que deveriam ter sido deletados?
- Após as correções (se houver) e aprovação de Rita, **Otto Rios (Orquestrador)** assume o fechamento, coordena o merge e encerra o pipeline, consolidando o ciclo evolutivo.

---

## 8. Fase 2: TDD e o "Test Agent" (Quality Assurance)

Como segunda fase desta evolução arquitetural, introduziremos o **Test Agent** focado inteiramente em Test-Driven Development (TDD) e Quality Assurance.

A nova estrutura modular baseada em Ports & Adapters e injeção de dependências é altamente testável, permitindo o isolamento completo dos efeitos colaterais. Isso viabiliza a existência de um agente dedicado exclusivamente a desenvolver testes e garantir a cobertura de código.

### 8.1 Responsabilidades do Test Agent
- **Testes Unitários no Domínio (Core):** Como as entidades e regras de negócio não possuem dependências externas, o agente criará testes rápidos com alta cobertura para lógicas puras (ex: parsing de Markdown, lógica de autocompactação, formatação de payloads).
- **Mocks Automáticos em Application:** Ao testar os Use Cases (serviços da camada `application`), o agente usará o test runner nativo do Node.js (`node --test` e `mock.fn()`) para "mockar" exclusivamente as interfaces (`ports`), garantindo que o use case orquestra corretamente as chamadas sem tocar no disco ou na rede.
- **Testes de Integração em Adapters:** O agente de testes será responsável por validar a comunicação real do adapter com o mundo externo, isolando essa lentidão dos testes rápidos de negócio.

### 8.2 Inserção no Fluxo de Trabalho
O fluxo nativo passará a contar com um gate extra de qualidade de código (shift-left):
`queue → playbook → worktree → implementar → [ test-agent ] → gates → commit → PR → review → done`

1. O **Implementador** (Bruno Teixeira) foca em montar a estrutura modular e codificar a funcionalidade.
2. O **Test Agent** assume a worktree logo em seguida (ou em paralelo, via TDD real guiado pela Planejadora) e escreve/ajusta os testes (`node --test`), garantindo a cobertura dos novos módulos e casos de uso.
3. Só após o "verde" do **Test Agent**, os gates avançam para o commit e, posteriormente, para a revisão humana e da Revisora (Rita Salles).

---

## 9. Top 10 Decisões para Redução de Contexto (O 80/20)

Aplicando o princípio de Pareto, estas são as 10 decisões arquiteturais e operacionais que trazem 80% do resultado na economia de tokens e precisão do LLM com apenas 20% do esforço:

1. **Handoffs Baseados Apenas em Interfaces (`ports`):** Ao delegar uma tarefa, um agente não precisa (e não deve) ler a implementação de um Adapter (ex: `GraphQLClient`). Ele precisa ler apenas a interface (`github.port.mjs`). Isso corta drasticamente o envio de código inútil no prompt.
2. **Módulos Independentes (Vertical Slices):** Ao trabalhar no módulo de `github`, o agente não recebe contexto estrutural do módulo de `context`. O escopo do LLM é cego ao resto do repositório por padrão.
3. **Limitação Estrita de Tamanho de Arquivo (100-200 linhas):** Arquivos gigantes saturam a atenção do LLM. Com regras que obrigam a quebra de arquivos grandes, quando um agente faz um "read file", ele consome no máximo 1k-2k tokens.
4. **Comunicação por Ponteiros (`Pointers`), Não Códigos Colados:** As Issues e os Playbooks NUNCA colam blocos enormes de código. Eles passam "ponteiros" (ex: `src/modules/github/application/AutoReview.mjs:10-25`). O LLM carrega o arquivo apenas se julgar necessário, sob demanda.
5. **DTOs Enxutos no Domínio:** Em vez de trafegar a gigante resposta JSON do GitHub API por toda a aplicação, os adaptadores a convertem na fronteira em objetos DTO (Data Transfer Objects) simples com 3 ou 4 propriedades vitais. A IA não precisa "ler" ou inferir payloads gigantescos.
6. **Personas de Especialização Extrema:** O *Test Agent* recebe estritamente a Especificação e o código a ser testado. O *Review Agent* recebe exclusivamente o Git Diff. Não se passa o "histórico completo da aplicação" para agentes que só fazem tarefas pontuais.
7. **Injeção de Dependência Limpa (Sem Objetos Globais Mágicos):** Em vez de injetar um `Context` global gigantesco com 50 instâncias (o que força o LLM a adivinhar o que usar), injetam-se estritamente as 2 ou 3 dependências necessárias no construtor do `UseCase`. O agente sabe exatamente o que tem disponível.
8. **Testes Unitários como Documentação Executável:** Quando um agente precisa entender o que um módulo vizinho faz, ele é instruído a ler o arquivo de teste unitário daquele módulo. O teste explica a entrada e saída esperadas de forma muito mais concisa (menos tokens) do que o código de produção complexo.
9. **Sessões Efêmeras (1 Issue = 1 Sessão):** Não se carrega memória de conversas passadas. Quando uma tarefa muda, a worktree muda e a janela de contexto do agente é resetada a zero. Evita-se o "vazamento de tokens" de assuntos resolvidos.
10. **Autocompactação de Diários (`agent-coordination`):** Em vez de manter um chat longo e infinito entre a Planejadora e o Implementador no `INDEX.md`, utiliza-se o serviço de autocompactação para, a cada 5 interações, resumir o histórico em uma única bala de decisões. O passado vira um sumário denso, economizando milhares de tokens.

---

## 10. Top 30 Partes da Aplicação para Focar (Ordem de Refatoração)

Para executar o desacoplamento de forma contínua e segura, a tabela abaixo lista as 30 principais partes do sistema que devem ser migradas, organizadas da infraestrutura básica até os fluxos complexos de agentes.

| Ordem | Componente / Arquivo Atual | Novo Módulo (Application / Adapter) | Descrição do Desacoplamento |
|---|---|---|---|
| 1 | `bin/prismanage.mjs` e `_engine/` | `shared/delivery/CLIRouter` | Ponto de entrada principal. Precisa ser refatorado para usar Injeção de Dependência (DI) e chamar os novos Use Cases em vez de rotear scripts estáticos. |
| 2 | `src/github/lib/graphql.mjs` | `github/adapters/GraphQLClient` | A fonte de dados principal do GitHub. Isolar side-effects de rede para trás de um `GithubPort`. |
| 3 | `src/github/lib/github.mjs` | `github/adapters/GithubFacade` | Os wrappers de 1-arg devem implementar a interface definida pelo `GithubPort` sem acoplar a lógica de negócio. |
| 4 | `src/lib/git.mjs` | `shared/adapters/GitAdapter` | Centraliza todas as chamadas ao binário `git` (spawn/exec) em uma classe concreta injetável. |
| 5 | `src/lib/sh.mjs` | `shared/adapters/ShellAdapter` | Isolamento de execução de comandos shell genéricos, permitindo mockar saídas de terminal nos testes. |
| 6 | `src/lib/fs.mjs` | `shared/adapters/FileSystemAdapter` | Manipulação de arquivos locais, garantindo que o núcleo não use `fs` ou `path` do Node.js diretamente. |
| 7 | `src/agent/lib/worktree.mjs` | `agents/adapters/WorktreeAdapter` | Responsável puramente pela parte física das worktrees (add/remove). Depende do `GitAdapter`. |
| 8 | `src/agent/sync/start.mjs` | `github/application/SyncWorktree` | Use Case: Orquestra a inicialização. Cria branch baseada na issue e invoca a criação da worktree. |
| 9 | `src/github/sync/state.mjs` | `github/application/UpdatePipelineState` | Use Case: Altera o estado canônico (labels `pipeline:*`) da issue no GitHub. |
| 10 | `src/github/sync/pr.mjs` | `github/application/CreatePullRequest` | Use Case: Empacota push da branch, criação de PR e movimentação do board. |
| 11 | `src/github/sync/done.mjs` | `github/application/MergeAndComplete` | Use Case: Merge seguro, deleção de branch remota e fechamento da issue (done). |
| 12 | `src/github/check/queue.mjs` | `github/application/GetQueue` | Use Case: Lógica de fila determinística baseada em dependências (`blocked_by`). Lógica pura, sem I/O. |
| 13 | `src/github/check/context.mjs` | `github/application/GetIssueContext` | Use Case: Compila o estado atual da issue, reviews e branch. |
| 14 | `src/lib/context/packet.mjs` | `context/application/CompilePacket` | Use Case: Geração e consolidação de contexto para a IA a partir dos arquivos e flags. |
| 15 | `templates/claude/hooks/lib/command-verbs.mjs` | `agents/core/CommandTokenizer` | Parser determinístico de comandos shell. Lógica de Domínio (Core), 0% dependências, altamente testável. |
| 16 | `templates/claude/hooks/pretool-guard.mjs` | `agents/application/GuardToolUse` | Use Case (Hook): Validação de segurança antes do uso de tools pelo Claude. |
| 17 | `templates/claude/hooks/session-guard.mjs` | `agents/application/GuardSession` | Use Case (Hook): Prevenção de colisões em ambiente multissessão e checagem de lock. |
| 18 | `templates/claude/hooks/pretool-prismanage-lock.mjs` | `agents/application/CheckLockState` | Use Case (Hook): Impede ações destrutivas quando as worktrees estão defasadas. |
| 19 | `src/github/lib/journal.mjs` | `github/application/ManageJournal` | Lógica de autocompactação e leitura do diário de implementação da issue. |
| 20 | `src/github/sync/journal.mjs` | `github/application/AppendJournal` | Use Case: Adição de interações de agentes e logs no comentário fixo da issue. |
| 21 | `src/docs/make/spec.mjs` | `docs/application/ScaffoldSpec` | Use Case: Leitura de templates e criação de arquivos base de Especificação de Requisitos. |
| 22 | `src/github/make/issue.mjs` | `github/application/CreateIssueFromSpec` | Use Case: Conversão do PRD (Markdown) em Issue formatada no GitHub. |
| 23 | `src/agent/lib/session.mjs` | `agents/core/Session` | Entidade do Domínio (Core). Contém regras de estado sobre as sessões ativas do agente. |
| 24 | `src/agent/lib/checkpoint.mjs` | `agents/application/ManageCheckpoint` | Use Case: Controle de snapshots/commits incrementais realizados durante a execução da IA. |
| 25 | `src/agent/lib/mailbox.mjs` | `agents/application/ManageMailbox` | Use Case: Gestão da caixa de entrada/saída (`agent-coordination`) entre planejador e implementador. |
| 26 | `src/github/sync/review.mjs` | `github/application/AutoReview` | Use Case: Postagem e atualização idempotente de reviews em PRs baseadas nos agentes Revisores. |
| 27 | `src/github/lib/actors.mjs` | `github/core/PersonaActor` | Entidade do Domínio (Core). Regras sobre quem pode fazer qual ação (`spec-planner`, `implementor`, etc). |
| 28 | `src/setup/run/claude.mjs` | `setup/application/ProvisionClaude` | Use Case: Lógica idempotente para ejetar/sincronizar hooks, agentes e templates locais do Claude Code. |
| 29 | `hooks/commit-msg.cjs` | `git-hooks/adapters/CommitMsgValidation` | Interceptador git-hook para validação strict de Conventional Commits (via CLI). |
| 30 | `hooks/pre-push.cjs` | `git-hooks/adapters/PrePushValidation` | Interceptador git-hook para garantir autorização, lint e validações estruturais antes de ir para nuvem. |