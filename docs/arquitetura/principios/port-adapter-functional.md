# Port & Adapter funcional

> **Princípio.** Este documento descreve **como** o repo isola I/O (rede,
> shell, disco) atrás de contrato. O **plano completo** de migração, ordem
> de execução e corte do que não foi adotado vive em
> [`packages/cli/docs/desacoplamento-pragmatico.md`](../../../packages/cli/docs/desacoplamento-pragmatico.md)
> — este doc é o princípio; aquele é o runbook.
>
> **Replicação:** as seções `[MOLDE]` valem para qualquer repo que adote a
> convenção; as `[ESPECÍFICO — senescal]` são valores concretos deste repo.

---

## 1. O que é `[MOLDE]`

**Port & Adapter funcional** é o estilo de isolar I/O em que:

- **Port** = contrato em forma de `@typedef` JSDoc + função `assert*` que
  valida fail-loud se um adapter não cumprir o contrato.
- **Adapter** = módulo/objeto que implementa o contrato (funções, não
  métodos de instância).
- **Wiring** = factory function que recebe adapters e devolve o use-case
  fechado — nunca `new Service(...)` via DI container.

O resultado: o use-case **recebe** o I/O pronto, não o invoca diretamente.
Testar = passar um adapter fake. Um agente (IA ou humano) que precisa
entender "o que o GitHub expõe" lê o port — não os 723 linhas do facade.

---

## 2. Por que existe `[MOLDE]`

Problemas que este princípio resolve — todos emergem quando o repo é
manuseado por **agentes de IA em paralelo**, não só por humanos:

| Problema | Como o princípio resolve |
|---|---|
| Use-case mistura lógica com rede/shell/disco | Use-case só recebe adapters; I/O vive em módulo separado |
| Teste unitário exige subir processo real | Adapter fake no lugar do real — teste roda em milissegundos |
| Agente precisa carregar 700 linhas pra entender um contrato | Carrega o port (50 linhas de typedef) — ponteiro, não paste |
| Mudança de provedor (ex.: GraphQL → REST) contamina use-case | Só o adapter muda; o port e o use-case seguem iguais |
| Repos tocados por múltiplos agentes perdem coerência de contrato | `assert*` fail-loud detecta adapter incompleto no ato |

A régua de "≤ 500 linhas" mede **sintoma** (tamanho); este princípio mede
**causa** (acoplamento de I/O). Um arquivo de 800 linhas só com strings
GraphQL é puro e testável — não precisa tocar. Um arquivo de 200 linhas
que mistura lógica + `spawnSync` + `writeFileSync` é o alvo real.

---

## 3. O que NÃO é `[MOLDE]`

Diferenças em relação à versão OOP clássica de Ports & Adapters
(Alistair Cockburn / Hexagonal):

| Versão OOP | Versão funcional (este repo) |
|---|---|
| Port = interface Java / trait Rust / abstract class | Port = `@typedef` JSDoc + `assert*` |
| Adapter = classe que implementa a interface | Adapter = objeto/módulo com funções |
| DI container resolve dependências em runtime | Factory function monta o use-case na mão |
| 5 camadas obrigatórias: `core/ports/adapters/application/delivery` | Só 2 camadas quando há I/O: `ports/` + `adapters/` |
| Todo módulo vira hexágono | Só vira hexágono quem **tem I/O real a isolar** |
| "≤ 500 linhas" como gate de qualidade | "Nenhum use-case chama shell/rede/disco direto" como gate |

**O que foi descartado conscientemente:**

- **Classes novas.** Na baseline de 2026-07-19 o repo tinha ~2 classes em 203
  arquivos (re-medição de 2026-12-15: 4 classes exportadas em 252 `.mjs` de
  `src/`). Introduzir `DelegateTaskService` com `constructor({...})` seria
  corpo estranho.
- **DI container.** Wiring é função — rastreável em grep, sem magia.
- **5 pastas por feature.** 5 saltos de arquivo por comando fazem o
  agente perder contexto — o oposto do objetivo de ser AI-friendly.
- **Refatorar o router primeiro.** Big-bang na raiz (file-system routing)
  destrói o que já funciona. O router é o **último** a mudar — se mudar.

---

## 4. Como se manifesta no repo `[ESPECÍFICO — senescal]`

Três hotspots diagnosticados na baseline de 2026-07-19 (`packages/cli/src/`,
203 arquivos `.mjs`; re-medição de 2026-12-15: 252 `.mjs`):

| Arquivo | Sintoma | Ação |
|---|---|---|
| `src/agent/lib/worktree.mjs` | 26 chamadas de shell (`spawnSync`) + 10 de disco (`fs`) no mesmo arquivo | **Passo 1 feito (#372):** `ShellPort`/`GitPort` em `agent/lib/contracts/worktree-ports.mjs`, injetados em `provision.mjs` — o provisionamento **recebe** o adapter |
| `src/github/lib/github.mjs` | 723 linhas de facade de rede, **sem nenhum port** formal; 42 consumidores em `github/{check,sync,make}` importam o arquivo inteiro (medição de 2026-12-15) | **Passo 2 (aberto):** definir `github.port` (typedef); facade implementa; consumidores dependem do contrato |
| `src/github/make/issues-from-spec.mjs` | Trinca completa: ~7 rede + ~5 shell + ~7 disco | Separar leitura de spec (disco) / criação de issue (rede) / git (shell) atrás dos ports dos dois passos anteriores |

**Molde canônico já existente:**
`packages/cli/src/release/lib/contracts/ReleaseTarget.mjs` — port de
release target em dialeto funcional (sem classe).

**Comandos read-only seguem arquivo único.** Preserva o file-system
routing do `_engine/discover.mjs` — o arquivo existir é o registro. Nada
de "factory tree" reintroduzindo wiring central.

---

## 5. Regras práticas `[MOLDE]`

**Quando criar port:**

1. O arquivo faz **2+ tipos de I/O** (rede + shell, shell + disco, etc.)
   — ex.: `worktree.mjs`, `issues-from-spec.mjs`.
2. O arquivo é **facade consumido por 3+ módulos** — ex.: `github.mjs` —
   e os consumidores precisam de um contrato estável, não do
   implementation detail.
3. O fluxo é **testado só por integração lenta** — um adapter fake
   habilitaria teste unitário rápido.
4. Há **mais de um provedor plausível** (ex.: targets de release: npm,
   wrangler) — o port captura o que é comum, os adapters capturam o que
   é específico.

**Quando NÃO criar port:**

1. O arquivo é **só lógica pura** (parsing, resolver, validator) — o
   teste já é unitário natural.
2. O arquivo é **read-only command** de file-system routing — quebrar em
   5 pastas custa mais contexto do que ganha.
3. O I/O é **pontual e isolado** (1 chamada de disco num helper) —
   port-ualizar seria overengineering.
4. A régua de linhas é o único motivador — arquivo de 678 linhas só com
   strings GraphQL não precisa tocar (`queries.mjs` é o exemplo).

**Gate de acoplamento (substitui régua de linhas):**

> "Nenhum use-case chama shell/rede/disco direto — só via adapter."

Tamanho vira **aviso**, não bloqueio. O revisor pode cobrar: "este
use-case está chamando `spawnSync` diretamente; deveria receber um
`ShellPort`." Mas não cobra: "este arquivo tem 520 linhas; quebre."

---

## 6. Exemplos reais `[ESPECÍFICO — senescal]`

### 6.1 Molde de port — `ReleaseTarget.mjs` (trecho)

```js
/**
 * @typedef {Object} ReleaseTarget
 * @property {string} slug        — ex.: 'npm', 'wrangler'
 * @property {string} name        — legível
 * @property {(dir: string) => boolean}              detect
 * @property {(dir: string) => string[]}             validateManifest
 * @property {(dir: string) => string}               readVersion
 * @property {(dir: string, version: string) => void} writeVersion
 * @property {(dir: string, log: object) => void}    build
 * @property {(dir: string, opts: {...}) => { published: boolean, registryUrl?: string }} publish
 */

export function assertTarget(obj) {
  const requiredMethods = ['detect', 'validateManifest', 'readVersion',
                           'writeVersion', 'build', 'publish'];
  const requiredProps = ['slug', 'name'];
  const missing = [];
  for (const prop of requiredProps)
    if (typeof obj[prop] !== 'string' || !obj[prop]) missing.push(`propriedade '${prop}'`);
  for (const method of requiredMethods)
    if (typeof obj[method] !== 'function') missing.push(`método '${method}'`);
  if (missing.length > 0)
    throw new Error(`ReleaseTarget '${obj?.slug ?? '?'}' incompleto — faltam: ${missing.join(', ')}`);
  return obj;
}
```

**Por que é o molde:** zero classe, typedef JSDoc + função `assert*`
fail-loud, adapter é objeto (não instância). Wiring é factory function
em `release/lib/pipeline.mjs`.

### 6.2 Hotspot sem port — `worktree.mjs` (diagnóstico pré-#372)

```js
import fs from 'node:fs';
import path from 'node:path';
import { git, listWorktrees as sharedListWorktrees } from '../../lib/git.mjs';
// ...
// 26 spawnSync + 10 fs.* espalhados no mesmo arquivo — alvo do passo 1
// do plano de desacoplamento.
```

À época do diagnóstico, o use-case (criar worktree, listar, remover)
**chamava shell e disco diretamente**. O passo 1 foi entregue (#372):
`GitPort`/`ShellPort` vivem em `agent/lib/contracts/worktree-ports.mjs`
(typedef + `assert*` + factories default) e são injetados em
`provision.mjs` — o provisionamento os recebe e o teste pode injetar fake.
O trecho acima é o diagnóstico pré-#372, preservado como contraste.

### 6.3 Facade sem port — `github.mjs` (trecho)

```js
// 723 linhas. 42 consumidores em github/{check,sync,make}
// (medição de 2026-12-15) importam o arquivo inteiro. Não há typedef
// de contrato — os consumidores dependem do implementation detail.
import { PROJECT_ID, REPO_OWNER, REPO_NAME, ... } from './config.mjs';
import { memoizeSync, memoizeAsync } from '#lib/cache';
import { getProjectId as _getProjectId } from './auth.mjs';
// ...
```

O passo 2 (aberto) define `github.port` (typedef); o facade passa a
implementá-lo; os 42 consumidores trocam a dependência do facade pela
dependência do contrato. `queries.mjs` (678 linhas de strings puras)
**fica como está** — não há I/O a isolar.

---

## 7. Como se replica em outros repos `[MOLDE]`

Para adotar este princípio num repo diferente:

1. **Meça I/O, não linhas.** `grep -rnE 'spawnSync|fetch\(|writeFileSync|execSync' src/`
   dá os hotspots reais. Arquivos com 2+ tipos de I/O são os alvos.
2. **Comece pelo molde já existente.** Se o repo já tem 1 contrato em
   dialeto funcional (typedef + assert), use-o como referência — não
   invente outro estilo.
3. **Só 2 pastas novas quando houver I/O** — `ports/` e `adapters/`.
   Não imponha `core/` + `application/` + `delivery/` em módulos que
   não precisam.
4. **Preserve o routing que já funciona.** Se o repo usa file-system
   routing, comando read-only continua arquivo único. O hexágono é para
   use-case com I/O, não para o command.
5. **Migre por folha, não por raiz.** Começar pelo router/entry-point é
   big-bang com blast radius máximo. Começar pelo hotspot de I/O mais
   isolado (ex.: `worktree.mjs`) prova o padrão com risco contido.
6. **Gate de acoplamento, não de tamanho.** O revisor cobra "use-case
   sem I/O direto"; não cobra "arquivo com ≤ N linhas".

**Invariante cross-repo:** port em dialeto funcional (typedef + assert)
é **preferível** a port em dialeto OOP (interface + classe) quando:
o repo já é majoritariamente funcional; há poucos ou nenhum DI
container em uso; a equipe valoriza rastreabilidade por grep mais que
type-safety formal. Se o repo for Java/Kotlin/Rust com type system
forte, o molde OOP pode fazer mais sentido — o princípio (isolar I/O)
é o mesmo; o dialeto muda.

---

## 8. Leituras correlatas

- **Plano completo de desacoplamento** (ordem, cortes, perguntas
  abertas): [`packages/cli/docs/desacoplamento-pragmatico.md`](../../../packages/cli/docs/desacoplamento-pragmatico.md)
- **Visão geral da arquitetura** (onde este princípio se encaixa no
  mapa): [`../visao-geral.md`](../visao-geral.md) — §4 cita este
  princípio como invariante #1 e #3.
- **Camada de agentes SDK-first** (consumidor principal do princípio —
  handoff por interface):
  [issue #182](https://github.com/matheusmaiberg/senescal/issues/182).
