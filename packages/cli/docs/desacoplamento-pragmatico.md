# Desacoplamento — Plano Pragmático

> **Status:** plano **ativo**. Síntese de uma revisão crítico × defesa da proposta original.
> A visão maximalista (Ports & Adapters completo, 5 camadas por módulo, Top 30) foi preservada como referência em [`archived/proposta-desacoplamento.md`](archived/proposta-desacoplamento.md).
> Este documento é o que **de fato será executado**: adota o *diagnóstico* daquela proposta e descarta o *aparato*.
>
> _Derivado em 2026-07-19._

---

## 0. Como este plano nasceu (e por que ele existe separado)

A proposta original foi submetida a dois pareceres independentes, ambos ancorados em medição do repositório real:

- Um **crítico cético** demonstrou que a *forma* da proposta é overengineering: a régua de "500 linhas" já está ~97% cumprida (medição de 2026-07-19, baseline: só 5 de 203 arquivos violam), o repo já tem 77 suites de teste, e itens como refatorar o router primeiro ou pôr hexágono num `check/status` de 76 linhas destroem o que já é bom.
- Um **advogado de defesa** demonstrou que o crítico mediu o eixo errado: o problema real não é tamanho, é **acoplamento de I/O**; a régua de linhas não enxerga os offenders reais; e o **handoff por interface** é infraestrutura de coordenação essencial para um repo tocado por agentes paralelos — que o corte "80/20" do crítico deixaria na mesa.

Os dois convergem numa conclusão só: **manter o diagnóstico, jogar fora a embalagem.** É isso que este documento codifica.

---

## 1. O diagnóstico que sobrevive (o problema real: acoplamento, não tamanho)

Tamanho de arquivo e acoplamento são eixos **independentes**. A proposta original perseguiu o eixo errado; este plano persegue o certo.

**Medição no repo (`packages/cli/src/` — baseline de 2026-07-19, 203 arquivos `.mjs`; re-medição de 2026-12-15: 252 `.mjs`, ver nota no fim da lista):**

- **Hotspots reais de I/O acoplado** (é aqui que dói para testar e para um LLM entender):
  - `src/agent/lib/worktree.mjs` — 26 chamadas de shell + 10 de disco no mesmo arquivo.
  - `src/github/make/issues-from-spec.mjs` — a trinca completa: ~7 de rede + 5 de shell + 7 de disco.
  - `src/github/lib/github.mjs` — 723 linhas de *facade* de rede **sem nenhum port** formal; 42 consumidores em `github/{check,sync,make}` importam o arquivo inteiro em vez de um contrato (re-medição de 2026-12-15 por grep de imports de `lib/github.mjs`: 42 nesses três dirs, 48 em `src/` no total — o "9" original era a contagem da baseline de 2026-07-19).
- **A régua de 500 linhas mede o sintoma errado:**
  - `src/github/lib/queries.mjs` tem 678 linhas e **zero** rede/shell/disco — são só strings GraphQL. A régua o mandaria quebrar por ganho nulo de testabilidade.
  - Existem arquivos **abaixo de 500 linhas que misturam 2+ tipos de I/O** e passariam batido: `src/lib/github-secrets.mjs` (~70 linhas, rede+shell), `src/setup/check/cli.mjs` (~85, shell+disco), `src/agent/lib/provision.mjs` (~254, shell+disco), `src/github/make/issue.mjs` (~266, shell+disco).
- **O buraco de testabilidade é real, apesar dos 77 testes:** dos 77 arquivos de teste, **1** usa `mock.fn`/`mock.method` (mock de porta). ~38 são puros, ~34 tocam disco real, ~11 sobem processo/rede/`gh` real. Os hotspots de I/O (`github.mjs`, `queries.mjs`, `issues-from-spec.mjs`) **não têm teste unitário dedicado** — só integração lenta ou nenhum. O que já é testado é a lógica pura já extraída (parsing, resolver, sessions).

> **Re-medição de 2026-12-15** (`packages/cli/src/`): 252 arquivos `.mjs` e 4 classes exportadas (`ConfigError` em `lib/errors.mjs`, `GhApiError` em `github/lib/gh-write.mjs`, `ConfigPersonaSource`/`JsonFileSessionRegistry` em `agent/lib/session-registry.mjs`) — contra o baseline de 2026-07-19 (203 `.mjs`, ~2 classes). Os hotspots e a régua acima são o diagnóstico daquela data; só os números citados como atuais foram re-medidos.

> **Domínio removido — providers:** `src/lib/providers-toml.mjs` e `src/lib/providers.mjs` existiram até `c84541d` (2026-08-06) e saíram da lista de hotspots porque já não estão na árvore — o histórico e o padrão desenhado a partir deles estão em §6.

**Conclusão:** o alvo não é "arquivos menores". É **isolar rede/shell/disco atrás de contrato nos poucos hotspots que realmente acoplam**, tornando-os mockáveis e legíveis por interface.

---

## 2. Princípios adotados (no dialeto que o repo já usa)

O repo **já pratica** Ports & Adapters — em estilo funcional, não em classe. Este plano estende esse dialeto em vez de importar outro.

1. **Estilo funcional, zero classe nova.** Port = `@typedef` (JSDoc) + função `assert*` de validação. Adapter = módulo/objeto. Wiring = *factory function*, nunca `new Service(...)`.
   - Molde de port já existente: `src/release/lib/contracts/ReleaseTarget.mjs` (textualmente: *"Nenhuma classe — apenas JSDoc typedef + função de validação"*).
   - Molde de wiring já existente: `createSessionRegistry` em `src/agent/lib/session-registry.mjs`.
   - Justificativa: na baseline de 2026-07-19 havia só ~2 classes em 203 arquivos (re-medição de 2026-12-15: 4 classes exportadas em 252 `.mjs` — ver §1). `DelegateTaskService` com `constructor({...})` (§4 da proposta original) seria um corpo estranho ao código.
2. **Só duas camadas ficam: `ports/` e `adapters/`.** As camadas `core/` + `application/` + `delivery/` como pastas **obrigatórias por feature** são descartadas. Vira pasta de módulo **apenas quando há I/O real a isolar**.
3. **Comando read-only continua arquivo único.** Isso preserva o *file-system routing* — `src/_engine/discover.mjs`: *"Nenhum registro manual. O arquivo existir é o registro."* Nada de "factory tree" que reintroduza wiring central.
4. **A régua de linhas vira um gate de acoplamento.** Substituir "≤ 500 linhas (bloqueia)" por: **"nenhum use-case chama shell/rede/disco direto — só via adapter"** (a Revisora já quase checa isso). Tamanho passa a ser **aviso**, não bloqueio.
5. **Handoff por interface é o objetivo AI-friendly de verdade.** Um agente que precisa saber "o que o GitHub expõe" deve carregar o **port** no prompt, não o facade GraphQL de 723 linhas. Somam-se, baratos e alinhados ao determinismo já perseguido: **DTOs enxutos na fronteira**, **ponteiros em vez de código colado**, **prompts fora do JS**.

---

## 3. Ordem de execução — por FOLHA, não pela raiz

O erro mais caro da proposta original era começar pelo router (`bin/senescal.mjs` + `_engine/`): big-bang no ponto de maior blast radius, num repo com agentes em worktrees paralelas. Aqui a raiz é **a última coisa**, se é que se toca nela.

| Passo | Alvo | Ação | Rede de segurança |
|---|---|---|---|
| 1 | `src/agent/lib/worktree.mjs` (26 shell + 10 disco) | Extrair `ShellPort` / `GitPort` (typedef + assert); worktree passa a **receber** o adapter. **Feito (#372):** `src/agent/lib/contracts/worktree-ports.mjs` (`GitPort`/`ShellPort` + asserts + factories default), injetado em `provision.mjs` (`createDefaultGitPort`/`createDefaultShellPort`). | Já tem integração `sync-start-worktree.test.mjs`. Maior ganho, risco isolado. |
| 2 | `src/github/lib/github.mjs` (723, facade sem port) | Definir `github.port` (typedef) e o facade implementá-lo; os 42 consumidores em `github/{check,sync,make}` (medição de 2026-12-15) dependem do **contrato**. `queries.mjs` **fica como está** (dado puro). **Segue aberto.** | Novo teste unitário mockando o port (usa o 1 mock existente como molde). |
| 3 | `src/github/make/issues-from-spec.mjs` (trinca) | Separar leitura de spec (disco) / criação de issue (rede) / git (shell) atrás dos ports dos passos 1–2. **Segue aberto** (o passo 1 já está disponível para reuso). | Reaproveita os ports já criados. |
| 4 | `_engine/` + `bin/senescal.mjs` | **Só se** os passos 1–3 provarem ganho. E ainda assim **preservando** o file-system routing — sem factory de DI central. | — |

**Regra de strangler seguro:** nunca deixar dois arquivos resolvendo para o **mesmo path de rota** ao mesmo tempo (o auto-discovery colide). Migração de um comando = mover o comportamento para o adapter e **apagar o legado no mesmo PR**, não "na última etapa".

---

## 4. O que foi cortado da visão arquivada — e por quê

| Item da proposta original | Decisão aqui | Motivo (ancorado no repo) |
|---|---|---|
| Régua "≤ 500 linhas" (bloqueante) | **Cortada** → vira gate de acoplamento | 97% já cumprem; geraria trabalho inútil (`queries.mjs` 678 puro) e perde offenders < 500 com I/O. |
| DI por **classe** com `constructor({...})` | **Cortada** → factory funcional (`typedef+assert`) | Na baseline de 2026-07-19 o repo tinha ~2 classes em 203 arquivos (re-medição de 2026-12-15: 4 classes exportadas em 252 `.mjs`); `ReleaseTarget.mjs` proíbe classe explicitamente. |
| 5 pastas (`core/ports/adapters/application/delivery`) por módulo | **Cortada** → só `ports/` + `adapters/`, e só onde há I/O | 5 saltos de arquivo por feature fazem o agente **perder** contexto, o oposto do objetivo. |
| Refatorar router **primeiro** (Top 30 item #1) | **Invertida** → router por último | Big-bang na raiz destrói o file-system routing (`discover.mjs`). |
| Hexágono em `check/status`, `queue` read-only | **Cortada** → arquivo único / Layered | A própria §0 da proposta já mandava Layered para leitura simples; a §2 se contradizia. |
| Personas fictícias + fluxo abrindo com `spec-planner` (Ada Prado etc.) | **Cortada** → orquestrador escreve o playbook direto | Decisão D-07 do projeto: **sem spec-planner** neste trabalho (consome limite). |
| "Test Agent / Fase 2 TDD" como desbloqueio futuro | **Reposicionada** | Testabilidade já existe para lógica pura; o que falta é mock dos fluxos de I/O — resolvido pelos ports dos passos 1–3, sem agente novo. |

**Contradições internas do doc arquivado** que este plano resolve por eliminação: "500 vs 100–200 linhas" (§1/§5 vs §9.3); "vertical-slice cego vs injeção cross-módulo" (§9.2 vs §4); "§0 proíbe hexágono para leitura simples vs §2 impõe em todo módulo".

---

## 5. Primeiro PR (mínimo e verificável)

> **Status (2026-12-15): passo 1 entregue (#372)** — `contracts/worktree-ports.mjs` injetado em `provision.mjs`. O texto abaixo é o plano original desse PR, preservado como registro do padrão provado; os passos 2–3 seguem abertos (§3).

**Escopo (plano original):** passo 1 da tabela — `worktree.mjs` recebendo `ShellPort`/`GitPort` (typedef + assert + factory), sem tocar em rota nenhuma.

**Verificação (não só testes):**
- `node --test` verde (rodar como `cd packages/cli && node --test` — o literal do bloco de gates quebra no Windows).
- Exercício real do fluxo: `senescal agent sync start issue-N` cria/remove worktree igual a antes.
- Diff não introduz `class` nova nem mexe em `_engine/`.

Este PR prova o padrão num caso, no dialeto do repo, com risco isolado — e habilita os passos 2–3 sem comprometer a arquitetura inteira de antemão.

---

## 6. Caso de estudo: providers (histórico)

Esta seção é **histórico**, não roadmap. Linha do tempo:

1. **Existiu** um domínio de providers (`src/lib/providers.mjs`, `src/lib/providers-toml.mjs`, `src/lib/models.mjs`, `agent/check/providers.mjs`, `setup/run/providers.mjs`) — endpoints Anthropic Messages mockáveis via registry + overrides TOML em `~/.prismanage`.
2. **O PR #329 (auto-discovery TOML) expôs os gaps** desse domínio: o `mergeProviders`/`resolveProvider` **throwava** em vez de retornar erros, e o throw subia ao catch genérico do engine (`"Erro não mapeado no plugin"`, `unexpected: true` — §6.3), apresentando erro de config como bug do produto; `providers-toml.mjs` reportava erro de parse via **`console.error` direto** (invisível em hooks); `detectProvider` retornava **string** sem diagnóstico (§6.4).
3. **O padrão das §6.2–6.5 foi desenhado a partir desses gaps**: ports que retornam `diagnostics[]`/`errors[]` em vez de throw/`console.error`, DTO `Diagnostic`, error classification por `err.kind`, detection rica e ordem por folha.
4. **O domínio foi removido em `c84541d` (2026-08-06, "substituído pelo CCR")** — 22 arquivos, −3487 linhas, incluindo os cinco módulos acima. O código atual prioriza `'ccr'` na detecção (`session-registry.mjs:34-45`) e não tem registry de providers; `src/lib/platform.mjs:5-6` registra que "providers foram removidos".
5. **Os ports de §6.2 seguem como padrão reaproveitável, condicionais a uma nova decisão de reintrodução** — nada aqui é uma recomendação default de recriar o domínio. Se um domínio de config similar voltar, ele precisará justificar-se frente ao CCR; §6.5 descreve a ordem em que o padrão seria reaplicado nesse cenário hipotético.

### 6.1 Domínio e hotspots (era do domínio removido)

Hotspots tal como existiam antes de `c84541d` (medição atual na árvore: todos ausentes):

| Hotspot | Tipo de I/O | Acoplamento à época |
|---|---|---|
| `src/lib/providers-toml.mjs` | disco (`fs`: `readdirSync`/`readFileSync`) + parse TOML | `console.error` direto em erro de leitura/parse (invisível em hooks) em vez de `diagnostics[]` |
| `src/lib/providers.mjs` | nenhum I/O próprio | `mergeProviders`/`resolveProvider` via validação que **throwa** — o erro subia ao catch genérico do engine (§6.3) e se apresentava como bug do produto; sem proveniência (bundled/config/toml) |
| `src/agent/lib/session-registry.mjs` — `detectProvider` (único sobrevivente) | nenhum I/O na detecção | Retorna **string** (`'ccr'` / `'custom'` / `'anthropic'` / `'unknown'`, `session-registry.mjs:42-50`) sem `reason`, `confidence` nem candidatos — ver §6.4. (O restante do arquivo faz o I/O de disco do registry de sessões: 9 ocorrências de `fs.*` por grep — 8 chamadas + 1 em comentário —, 0 `console.error`, 0 `throw`.) |

`agent/check/providers.mjs` montava a inspeção manualmente, sem proveniência nem diagnostics do TOML; removido em `c84541d`, restou só a menção stale em `src/lib/env-loader.mjs:9-11`.

### 6.2 Ports desenhados (dialeto canônico)

Ports no dialeto da §2: `@typedef` JSDoc + função `assert*`, zero classe nova. Desenhados a partir dos gaps do PR #329 (§6.1) e **não implementados** — o domínio foi removido antes de o padrão ser aplicado; valem como desenho reaproveitável (§6.5).

Tipo mínimo usado pelos ports (campos observados no domínio removido; detalhes finais a definir numa eventual reintrodução):

```js
/**
 * @typedef {object} Provider
 * @property {string} protocol — ex.: 'anthropic' (Anthropic Messages)
 * @property {string|null} baseUrl — null = endpoint oficial
 * @property {string} apiKeyEnv — NOME da env var da chave (nunca o valor)
 * @property {Record<string, string|null>} models — alias → modelo (ex.: default)
 */
/**
 * @typedef {object} ValidationError
 * @property {string} code — ex.: 'provider.invalid', 'registry.incomplete'
 * @property {string} message — legível pro humano
 * @property {string} [providerId] — provider afetado (quando aplicável)
 */
```

**Port `ProviderSource`** (typedef JSDoc + `assertProviderSource`):

```js
/**
 * @typedef {object} ProviderLoadResult
 * @property {Record<string, Provider>} providers
 * @property {Diagnostic[]} diagnostics — NUNCA throw; erros vão aqui
 */
/**
 * @typedef {object} ProviderSource
 * @property {(home?: string) => ProviderLoadResult} loadProviders
 */
```

**Port `ProviderRegistry`** (typedef JSDoc + `assertProviderRegistry`):

```js
/**
 * @typedef {object} RegistryResult
 * @property {Record<string, Provider>} providers
 * @property {ValidationError[]} errors — NUNCA throw; erros vão aqui
 * @property {Record<string, 'bundled'|'config'|'toml'>} provenance
 */
/**
 * @typedef {object} ProviderRegistry
 * @property {(config?) => RegistryResult} resolveProviders
 * @property {(id, providers?) => Provider} resolveProvider
 */
```

**DTO `Diagnostic`** — tipo de dado transversal que flui entre camadas, **não é um port** (se merece port próprio, ex.: um `DiagnosticSink`, é a pergunta aberta §7, item 5):

```js
/**
 * @typedef {object} Diagnostic
 * @property {'warn'|'error'} severity
 * @property {string} code — ex: 'toml.invalid', 'toml.schema', 'registry.incomplete'
 * @property {string} message — legível pro humano
 * @property {string} [file] — arquivo TOML (quando aplicável)
 * @property {string} [field] — campo do schema (quando aplicável)
 */
```

### 6.3 Error classification no engine

**Hoje a classificação existe (TG-02, #61)** — o trecho abaixo é o caso de estudo que a motivou. Na época do domínio de providers (§6.1) **não havia classificação**: o catch de execução de plugin devolvia sempre `unexpected: true`, `"Erro não mapeado no plugin"` e fix hint de bug do senescal ("abra uma issue"), e nenhum erro de domínio carrega `err.kind` (grep `err.kind` em `src/`: 0 ocorrências). Todo throw virava "bug do produto" — foi assim que o throw do registry do domínio removido se apresentou ao usuário.

A implementação real tem **dois caminhos classificados** (não `err.kind`): `ConfigError` (`src/lib/errors.mjs`, contrato de config/env ausente — `err instanceof ConfigError` ⇒ `unexpected: false` + `fixHint` acionável) **e** erro esperado (`err.expected === true`, ex.: `GhApiError` — mensagem já clara com `fixHint` próprio ⇒ `unexpected: false`); só o throw genérico restante mantém o comportamento histórico (`unexpected: true`). O desenho com `err.kind` abaixo fica como molde/contraste, não como descrição do código atual.

Desenho (trecho abreviado — a lógica mora hoje em `makePluginErrorResponse` (`runner.mjs:187-216`), que delega a `makeErrorResponse` (`runner.mjs:218-…`), cuja assinatura exige também `domain`/`action`/`subcommand`/`retryCommand`/`startMs`/`dryRun`/`rawError`):

```js
catch (err) {
  if (err.kind === 'config') {
    return makeErrorResponse({
      unexpected: false,  // ← NÃO é bug do produto
      message: err.message,
      fixHint: err.fixHint,  // vem do próprio erro classificado
    });
  }
  // fallback genérico (bug real)
  return makeErrorResponse({ unexpected: true, /* ...campos atuais... */ });
}
```

**Ponte `errors[]` → catch (quem converte): ninguém, por desenho.** Coerente com §6.2 ("registry NUNCA throwa"): o `ProviderRegistry` retorna `errors[]` e **nunca alcança este catch** — quem consome o registry trata `errors[]` como resultado normal (status `error` com as mensagens, sem exceção). O ramo `err.kind === 'config'` vale apenas para adapters/use-cases que **optem por lançar** um erro já classificado (ex.: um adapter de I/O que falha de forma irrecuperável e prefere throw a diagnostics): nesse caso, quem lança carrega `err.kind = 'config'` e `err.fixHint` no próprio erro, e o engine apenas repassa. Sem conversor implícito entre `errors[]` e throw — as duas vias são alternativas declaradas, não uma ponte automática.

`err.kind` (string no erro) em vez de subclasse de `Error` — subclasse colidiria com o princípio "zero classe nova" da §2. (A implementação real, #61, tomou o caminho inverso para o erro de config: subclasse `ConfigError` + `instanceof` no runner — exceção pontual e deliberada, não molde geral de erro de domínio.)

### 6.4 Detection rica

Hoje `detectProvider(env = process.env)` (`session-registry.mjs:42-50`) tem **um** parâmetro (`env`) e retorna só a string do provider (`'ccr'` prioritário, `session-registry.mjs:34-45`); `'unknown'` não explica o porquê. Desenho: passar de `string` para um resultado com diagnóstico:

```js
/**
 * @typedef {object} DetectionResult
 * @property {string} providerId
 * @property {'exact'|'prefix'|'fallback'|'unknown'} confidence
 * @property {string} reason — por quê esse provider (ou por quê unknown)
 * @property {string[]} candidates — providers parcialmente compatíveis
 */
```

**Breaking change** (não é drop-in): o retorno muda de `string` para `DetectionResult`, e **todo consumidor precisa migrar** — em especial o único atual, `agent/sync/session.mjs:96-105`, que faz `provider = detectProvider(ctx.env)` (linha 99) e passa `provider` direto a `registry.register(sessionId, { provider, ... })` (linha 105). Migração: capturar o objeto e extrair a string — `const provider = detectProvider(ctx.env).providerId` (idem no ramo `--provider`, que seguiria string pura) — mantendo `register` recebendo string. O `providerId` carrega exatamente a string de hoje (`'ccr'` / `'custom'` / `'anthropic'` / `'unknown'`), então a migração é mecânica, mas é uma mudança de contrato: quem chamava `detectProvider` esperando string quebra sem ela.

### 6.5 Ordem condicional de reaproveitamento (por folha)

**Condicional, não prescritiva:** nada abaixo manda recriar o domínio — ele foi removido em `c84541d` em favor do CCR (§6, abertura). Se — e só se — uma **nova decisão** reintroduzir um domínio de config similar (justificando frente ao CCR), aplicar o padrão nesta ordem, mesma regra da §3: adapter de I/O primeiro (a folha), engine por último.

| Passo | Alvo | Mudança (se reintroduzido) |
|---|---|---|
| 1 | adapter de I/O (ex.: o antigo `providers-toml.mjs`) | Adapter + port `ProviderSource` (§6.2); erros de parse/validação vão para `diagnostics[]`, nunca `console.error` direto |
| 2 | registry (ex.: o antigo `providers.mjs`) | Adapter + port `ProviderRegistry` (§6.2); em vez de throw, `errors[]` + `provenance` (bundled/config/toml) |
| 3 | consumidores (ex.: o antigo `models.mjs` e use-cases) | Consomem os ports de §6.2; sem imports diretos dos adapters |
| 4 | use-case de inspeção (ex.: o antigo `agent/check/providers.mjs`) | Exibe proveniência + diagnostics + errors |
| 5 | `_engine/runner.mjs` (existente) | Error classification (§6.3) — **já entregue (#61)** via `ConfigError` → `unexpected: false`; num domínio reintroduzido, reusar esse caminho em vez de criar outro |
| 6 | Scaffold + robustez | Setup de provider, regex de `apiKeyEnv`, VS Code profiles — só depois dos passos 1–5 |

---

## 7. Perguntas que continuam abertas (a responder antes de escalar além do passo 1)

1. **Critério objetivo de parada:** até onde vale isolar I/O? A linha proposta é "hotspots com 2+ tipos de I/O acoplado"; confirmar que `github.mjs`/`worktree.mjs`/`issues-from-spec.mjs` são a lista fechada.
2. **Gate de acoplamento na prática:** como a Revisora detecta "shell/rede/disco direto num use-case" de forma determinística (grep de `spawn`/`fetch`/`writeFileSync` fora de `adapters/`)?
3. **Convivência durante a migração:** confirmado que cada passo apaga o legado no mesmo PR (sem colisão de rota no auto-discovery)?
4. **Ganho medido:** definir a métrica de sucesso do passo 1 (ex.: nº de casos de I/O agora mockáveis; redução de tokens no handoff que só carrega o port).
5. **Critério para Diagnostic DTO:** quando um tipo de dado transversal (diagnostics, validation errors) precisa de port próprio vs ser só DTO? (Aberto em §6.2: `Diagnostic` está documentado como DTO, não como port — um port próprio, ex. `DiagnosticSink`, só entra se aparecer um segundo consumidor de diagnostics além dos adapters.)

---

> Visão de longo prazo / maximalista preservada em [`archived/proposta-desacoplamento.md`](archived/proposta-desacoplamento.md) — consultar quando/se o repo crescer a ponto de justificar mais aparato.
