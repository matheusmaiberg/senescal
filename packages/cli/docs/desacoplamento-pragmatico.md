# Desacoplamento — Plano Pragmático

> **Status:** plano **ativo**. Síntese de uma revisão crítico × defesa da proposta original.
> A visão maximalista (Ports & Adapters completo, 5 camadas por módulo, Top 30) foi preservada como referência em [`archived/proposta-desacoplamento.md`](archived/proposta-desacoplamento.md).
> Este documento é o que **de fato será executado**: adota o *diagnóstico* daquela proposta e descarta o *aparato*.
>
> _Derivado em 2026-07-19._

---

## 0. Como este plano nasceu (e por que ele existe separado)

A proposta original foi submetida a dois pareceres independentes, ambos ancorados em medição do repositório real:

- Um **crítico cético** demonstrou que a *forma* da proposta é overengineering: a régua de "500 linhas" já está ~97% cumprida (só 5 de 203 arquivos violam), o repo já tem 77 suites de teste, e itens como refatorar o router primeiro ou pôr hexágono num `check/status` de 76 linhas destroem o que já é bom.
- Um **advogado de defesa** demonstrou que o crítico mediu o eixo errado: o problema real não é tamanho, é **acoplamento de I/O**; a régua de linhas não enxerga os offenders reais; e o **handoff por interface** é infraestrutura de coordenação essencial para um repo tocado por agentes paralelos — que o corte "80/20" do crítico deixaria na mesa.

Os dois convergem numa conclusão só: **manter o diagnóstico, jogar fora a embalagem.** É isso que este documento codifica.

---

## 1. O diagnóstico que sobrevive (o problema real: acoplamento, não tamanho)

Tamanho de arquivo e acoplamento são eixos **independentes**. A proposta original perseguiu o eixo errado; este plano persegue o certo.

**Medição no repo (`packages/cli/src/`, 203 arquivos `.mjs`):**

- **Hotspots reais de I/O acoplado** (é aqui que dói para testar e para um LLM entender):
  - `src/agent/lib/worktree.mjs` — 26 chamadas de shell + 10 de disco no mesmo arquivo.
  - `src/github/make/issues-from-spec.mjs` — a trinca completa: ~7 de rede + 5 de shell + 7 de disco.
  - `src/github/lib/github.mjs` — 723 linhas de *facade* de rede **sem nenhum port** formal; 9 consumidores importam o arquivo inteiro em vez de um contrato.
- **A régua de 500 linhas mede o sintoma errado:**
  - `src/github/lib/queries.mjs` tem 678 linhas e **zero** rede/shell/disco — são só strings GraphQL. A régua o mandaria quebrar por ganho nulo de testabilidade.
  - Existem arquivos **abaixo de 500 linhas que misturam 2+ tipos de I/O** e passariam batido: `src/lib/github-secrets.mjs` (~70 linhas, rede+shell), `src/setup/check/cli.mjs` (~85, shell+disco), `src/agent/lib/provision.mjs` (~254, shell+disco), `src/github/make/issue.mjs` (~266, shell+disco).
- **O buraco de testabilidade é real, apesar dos 77 testes:** dos 77 arquivos de teste, **1** usa `mock.fn`/`mock.method` (mock de porta). ~38 são puros, ~34 tocam disco real, ~11 sobem processo/rede/`gh` real. Os hotspots de I/O (`github.mjs`, `queries.mjs`, `issues-from-spec.mjs`) **não têm teste unitário dedicado** — só integração lenta ou nenhum. O que já é testado é a lógica pura já extraída (parsing, resolver, sessions).

**Conclusão:** o alvo não é "arquivos menores". É **isolar rede/shell/disco atrás de contrato nos poucos hotspots que realmente acoplam**, tornando-os mockáveis e legíveis por interface.

---

## 2. Princípios adotados (no dialeto que o repo já usa)

O repo **já pratica** Ports & Adapters — em estilo funcional, não em classe. Este plano estende esse dialeto em vez de importar outro.

1. **Estilo funcional, zero classe nova.** Port = `@typedef` (JSDoc) + função `assert*` de validação. Adapter = módulo/objeto. Wiring = *factory function*, nunca `new Service(...)`.
   - Molde de port já existente: `src/release/lib/contracts/ReleaseTarget.mjs` (textualmente: *"Nenhuma classe — apenas JSDoc typedef + função de validação"*).
   - Molde de wiring já existente: `createSessionRegistry` em `src/agent/lib/session-registry.mjs`.
   - Justificativa: só há ~2 classes em 203 arquivos. `DelegateTaskService` com `constructor({...})` (§4 da proposta original) seria um corpo estranho ao código.
2. **Só duas camadas ficam: `ports/` e `adapters/`.** As camadas `core/` + `application/` + `delivery/` como pastas **obrigatórias por feature** são descartadas. Vira pasta de módulo **apenas quando há I/O real a isolar**.
3. **Comando read-only continua arquivo único.** Isso preserva o *file-system routing* — `src/_engine/discover.mjs`: *"Nenhum registro manual. O arquivo existir é o registro."* Nada de "factory tree" que reintroduza wiring central.
4. **A régua de linhas vira um gate de acoplamento.** Substituir "≤ 500 linhas (bloqueia)" por: **"nenhum use-case chama shell/rede/disco direto — só via adapter"** (a Revisora já quase checa isso). Tamanho passa a ser **aviso**, não bloqueio.
5. **Handoff por interface é o objetivo AI-friendly de verdade.** Um agente que precisa saber "o que o GitHub expõe" deve carregar o **port** no prompt, não o facade GraphQL de 723 linhas. Somam-se, baratos e alinhados ao determinismo já perseguido: **DTOs enxutos na fronteira**, **ponteiros em vez de código colado**, **prompts fora do JS**.

---

## 3. Ordem de execução — por FOLHA, não pela raiz

O erro mais caro da proposta original era começar pelo router (`bin/prismanage.mjs` + `_engine/`): big-bang no ponto de maior blast radius, num repo com agentes em worktrees paralelas. Aqui a raiz é **a última coisa**, se é que se toca nela.

| Passo | Alvo | Ação | Rede de segurança |
|---|---|---|---|
| 1 | `src/agent/lib/worktree.mjs` (26 shell + 10 disco) | Extrair `ShellPort` / `GitPort` (typedef + assert); worktree passa a **receber** o adapter. | Já tem integração `sync-start-worktree.test.mjs`. Maior ganho, risco isolado. |
| 2 | `src/github/lib/github.mjs` (723, facade sem port) | Definir `github.port` (typedef) e o facade implementá-lo; os 9 consumidores dependem do **contrato**. `queries.mjs` **fica como está** (dado puro). | Novo teste unitário mockando o port (usa o 1 mock existente como molde). |
| 3 | `src/github/make/issues-from-spec.mjs` (trinca) | Separar leitura de spec (disco) / criação de issue (rede) / git (shell) atrás dos ports dos passos 1–2. | Reaproveita os ports já criados. |
| 4 | `_engine/` + `bin/prismanage.mjs` | **Só se** os passos 1–3 provarem ganho. E ainda assim **preservando** o file-system routing — sem factory de DI central. | — |

**Regra de strangler seguro:** nunca deixar dois arquivos resolvendo para o **mesmo path de rota** ao mesmo tempo (o auto-discovery colide). Migração de um comando = mover o comportamento para o adapter e **apagar o legado no mesmo PR**, não "na última etapa".

---

## 4. O que foi cortado da visão arquivada — e por quê

| Item da proposta original | Decisão aqui | Motivo (ancorado no repo) |
|---|---|---|
| Régua "≤ 500 linhas" (bloqueante) | **Cortada** → vira gate de acoplamento | 97% já cumprem; geraria trabalho inútil (`queries.mjs` 678 puro) e perde offenders < 500 com I/O. |
| DI por **classe** com `constructor({...})` | **Cortada** → factory funcional (`typedef+assert`) | Repo tem ~2 classes em 203 arquivos; `ReleaseTarget.mjs` proíbe classe explicitamente. |
| 5 pastas (`core/ports/adapters/application/delivery`) por módulo | **Cortada** → só `ports/` + `adapters/`, e só onde há I/O | 5 saltos de arquivo por feature fazem o agente **perder** contexto, o oposto do objetivo. |
| Refatorar router **primeiro** (Top 30 item #1) | **Invertida** → router por último | Big-bang na raiz destrói o file-system routing (`discover.mjs`). |
| Hexágono em `check/status`, `queue` read-only | **Cortada** → arquivo único / Layered | A própria §0 da proposta já mandava Layered para leitura simples; a §2 se contradizia. |
| Personas fictícias + fluxo abrindo com `spec-planner` (Ada Prado etc.) | **Cortada** → orquestrador escreve o playbook direto | Decisão D-07 do projeto: **sem spec-planner** neste trabalho (consome limite). |
| "Test Agent / Fase 2 TDD" como desbloqueio futuro | **Reposicionada** | Testabilidade já existe para lógica pura; o que falta é mock dos fluxos de I/O — resolvido pelos ports dos passos 1–3, sem agente novo. |

**Contradições internas do doc arquivado** que este plano resolve por eliminação: "500 vs 100–200 linhas" (§1/§5 vs §9.3); "vertical-slice cego vs injeção cross-módulo" (§9.2 vs §4); "§0 proíbe hexágono para leitura simples vs §2 impõe em todo módulo".

---

## 5. Primeiro PR (mínimo e verificável)

**Escopo:** passo 1 da tabela — `worktree.mjs` recebendo `ShellPort`/`GitPort` (typedef + assert + factory), sem tocar em rota nenhuma.

**Verificação (não só testes):**
- `node --test` verde (rodar como `cd packages/cli && node --test` — o literal do bloco de gates quebra no Windows).
- Exercício real do fluxo: `prismanage agent sync start issue-N` cria/remove worktree igual a antes.
- Diff não introduz `class` nova nem mexe em `_engine/`.

Este PR prova o padrão num caso, no dialeto do repo, com risco isolado — e habilita os passos 2–3 sem comprometer a arquitetura inteira de antemão.

---

## 6. Perguntas que continuam abertas (a responder antes de escalar além do passo 1)

1. **Critério objetivo de parada:** até onde vale isolar I/O? A linha proposta é "hotspots com 2+ tipos de I/O acoplado"; confirmar que `github.mjs`/`worktree.mjs`/`issues-from-spec.mjs` são a lista fechada.
2. **Gate de acoplamento na prática:** como a Revisora detecta "shell/rede/disco direto num use-case" de forma determinística (grep de `spawn`/`fetch`/`writeFileSync` fora de `adapters/`)?
3. **Convivência durante a migração:** confirmado que cada passo apaga o legado no mesmo PR (sem colisão de rota no auto-discovery)?
4. **Ganho medido:** definir a métrica de sucesso do passo 1 (ex.: nº de casos de I/O agora mockáveis; redução de tokens no handoff que só carrega o port).

---

> Visão de longo prazo / maximalista preservada em [`archived/proposta-desacoplamento.md`](archived/proposta-desacoplamento.md) — consultar quando/se o repo crescer a ponto de justificar mais aparato.
