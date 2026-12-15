# Índice de `docs/arquitetura/`

Criado em **2026-12-15** (issue #503) como espelho do índice de
`docs/especificacoes/INDEX.md`: cada doc de arquitetura responde a **uma
pergunta** — esta tabela diz qual é, onde está a resposta e **quando
carregar** o doc. Carregue só a linha da pergunta que você tem; a
`visao-geral.md` é a entrada para quem chega agora.

## Raiz

| Pergunta | Doc | Quando carregar |
|---|---|---|
| "O que é esse repo e por onde começo?" (mapa, camadas, invariantes) | [visao-geral.md](visao-geral.md) | 1ª sessão de qualquer agente/humano novo |
| "Qual o fluxo de processo ponta a ponta?" (diagrama) | [fluxo-de-processo.mermaid](fluxo-de-processo.mermaid) | Ao entender o ciclo de vida completo |

## Camadas — onde fica o que eu quero mudar?

| Pergunta | Doc | Quando carregar |
|---|---|---|
| "Como o CLI descobre, roteia e executa comandos?" | [engine.md](camadas/engine.md) | Ao tocar `_engine/`, `bin/` ou o runner |
| "Quando algo é `src/lib/` (biblioteca compartilhada) vs domínio?" | [lib-vs-domain.md](camadas/lib-vs-domain.md) | Ao decidir onde um módulo novo mora |
| "Quais diretórios existem (`.claude/` × `.senescal/` × `worktrees/`), quem é dono e o que versiona?" | [fronteira-diretorios.md](camadas/fronteira-diretorios.md) | Dúvida sobre onde trabalho/estado pode morar |
| "Qual o dono e o gatilho de cada diretório? Por que SDK-first e não unificar?" | [fronteiras-de-propriedade.md](camadas/fronteiras-de-propriedade.md) | Ao mexer em worktrees, sessões ou provisionamento de `.claude/` |

## Contratos — qual o formato exato na fronteira?

| Pergunta | Doc | Quando carregar |
|---|---|---|
| "Quais blocos, campos e defaults o config do senescal aceita?" | [config-contract.md](contratos/config-contract.md) | Ao ler/escrever `.senescal/config.json` (revisor confere aqui) |
| "Qual o contrato de contexto por papel (ContextPacket, recorte, seções)?" | [agent-packet.md](contratos/agent-packet.md) | Ao mexer em `check packet` ou no recorte por papel |
| "Qual o contrato de um subcomando CLI (plugin) — entrada, envelope, erros?" | [command-contract.md](contratos/command-contract.md) | Ao criar/alterar qualquer plugin `<domain>/<action>/<sub>.mjs` |

## Princípios — quais invariantes nunca quebro?

| Pergunta | Doc | Quando carregar |
|---|---|---|
| "Por que file-system routing é o registro (zero registro manual)?" | [file-system-routing.md](principios/file-system-routing.md) | Ao criar comando novo ou questionar wiring central |
| "Por que funcional, sem classes (port = typedef + assert, wiring = factory)?" | [funcional-sem-classes.md](principios/funcional-sem-classes.md) | Ao desenhar port/adapter/service novo |
| "Como isolar I/O (rede/shell/disco) atrás de contrato, e em que ordem migrar?" | [port-adapter-functional.md](principios/port-adapter-functional.md) | Ao port-ualizar um hotspot de I/O |
| "Por que handoff por interface/ponteiro e nunca por paste do body?" | [handoff-por-interface.md](principios/handoff-por-interface.md) | Ao passar contexto entre agentes/módulos/comandos |

## Sistemas — como funciona X?

| Pergunta | Doc | Quando carregar |
|---|---|---|
| "Como o config é carregado e mergeado (defaults × overrides × `.env`)?" | [config.md](sistemas/config.md) | Ao mexer no loader, em `paths` ou em precedência de env |
| "Como o senescal fala com GitHub — transport, queries, mutations, ciclo?" | [github-integration.md](sistemas/github-integration.md) | Ao tocar qualquer coisa em `src/github/` |
| "SDK vs manual, radar de colisão, merge, master-fixo?" | [worktrees.md](sistemas/worktrees.md) | Ao mexer em criação/merge/limpeza de worktrees |
| "Qual o contrato de um agent/template (frontmatter, persona, packet)?" | [agents.md](sistemas/agents.md) | Ao criar/alterar persona ou agent |
| "Como hooks são registrados, disparados e como o bloqueio funciona?" | [hooks.md](sistemas/hooks.md) | Ao criar/alterar regra de hook |
| "Como um plugin nasce, é descoberto, executa e retorna?" | [plugins.md](sistemas/plugins.md) | Ao criar plugin novo (passo a passo) |
| "Como o pipeline de release funciona (contracts, targets, publish)?" | [release.md](sistemas/release.md) | Ao mexer no pipeline de release |

## Como manter este índice

- Ao criar/renomear um doc em `docs/arquitetura/`, adicione/ajuste a linha dele aqui (grupo, pergunta, quando carregar).
- Confira os links com `senescal docs check conventions` (cwd = raiz do repo) — link quebrado de doc é drift, não detalhe.
- Números datados neste índice ou nos docs agrupados (ex.: contagens de arquivos/classes/consumidores) citam a data da medição; ao re-medir, atualize o número **e** a data, preservando a proveniência do baseline quando ele for histórico.
