# Funcional, sem classes

> **Princípio de arquitetura.** Este repositório adota estilo funcional para
> contratos e injeção de dependência: **nenhuma classe nova** é introduzida
> para representar ports, adapters ou services. Port = `@typedef` JSDoc + função
> `assert*` de validação. Adapter = módulo ou objeto literal. Wiring = factory
> function, nunca `new Service(...)`.
>
> **Replicação:** as seções `[MOLDE]` são reutilizáveis por outros repos que
> adotarem a convenção. As seções `[ESPECÍFICO]` descrevem o senescal — outros
> repos as reescrevem com os próprios caminhos e contratos.
>
> **Fonte canônica:** este doc consolida o princípio. O plano de execução
> (ordem de passos, hotspots, o que foi cortado) vive em
> `packages/cli/docs/desacoplamento-pragmatico.md` — não reescrito aqui.

---

## 1. O que é `[MOLDE]`

Uma **regra de dialeto** para escrever contratos de arquitetura (ports, adapters,
wiring) em JavaScript/Node ESM sem recorrer a OOP. Em vez da trinca clássica
`interface` + `class` + `constructor`, o repo usa:

| Conceito     | OOP tradicional                      | Funcional (senescal)                         |
|--------------|--------------------------------------|------------------------------------------------|
| Port         | `interface` ou classe abstrata       | `@typedef` JSDoc + função `assert*`            |
| Adapter      | `class X implements IPort`           | Módulo ou objeto literal que honra o typedef   |
| Wiring       | `new Service(dep1, dep2)`            | Factory function `createService(deps)`         |
| Validação    | Compilador (TypeScript)              | Fail-loud em runtime (`assertTarget(obj)`)     |

O código resultante é **plano**: funções e objetos, sem hierarquia de classes.
A validação de contrato acontece no **wiring** (a factory chama o `assert*`),
não na compilação.

---

## 2. Por que existe `[MOLDE]`

Três problemas concretos que este princípio evita:

1. **Corpo estranho ao código.** Num repo majoritariamente funcional, cada
   classe nova é uma exceção que o leitor tem que justificar mentalmente.
   Consistência vence pureza teórica — melhor um dialeto só do que dois
   convivendo.
2. **Custo de contexto para agentes de IA.** Uma hierarquia de classes exige
   carregar múltiplos arquivos (interface + implementação + factory) para
   entender "o que isso faz". Um `@typedef` + factory cabe num único trecho
   legível pelo agente sem pular de arquivo.
3. **Validez do contrato sem TypeScript.** Num codebase ESM puro (`.mjs`, sem
   compilação), a única forma de garantir que um adapter honra o port é
   **validar em runtime**. A função `assert*` é o "compilador" do repo —
   fail-loud, descritiva, no ponto de wiring.

Alternativas consideradas e rejeitadas: TypeScript estrito (custo de build +
migração), 5 camadas hexagonais por módulo (overengineering — ver §4 do
`desacoplamento-pragmatico.md`), factory tree central (destrói o file-system
routing).

---

## 3. Como se manifesta no repo `[ESPECÍFICO — senescal]`

Caminhos canônicos dentro de `packages/cli/`:

| Arquivo                                           | Papel                                              |
|---------------------------------------------------|----------------------------------------------------|
| `src/release/lib/contracts/ReleaseTarget.mjs`     | **Molde de port**: typedef + `assertTarget`        |
| `src/agent/lib/session-registry.mjs`              | **Molde de factory**: `createSessionRegistry`      |
| `src/_engine/discover.mjs`                        | **Módulo que exporta função** — "o arquivo existir é o registro" |

**Medição (baseline de 2026-07-19):** ~2 classes em 203 arquivos `.mjs` de
`src/`; as duas exceções de então (`ConfigPersonaSource` e
`JsonFileSessionRegistry`) estavam **ambas** em `session-registry.mjs` —
herança histórica, não regra. **Re-medição de 2026-12-15:** 252 `.mjs` e 4
classes exportadas em `src/` — as duas históricas mais `ConfigError`
(`lib/errors.mjs`) e `GhApiError` (`github/lib/gh-write.mjs`). O texto do próprio
`ReleaseTarget.mjs` é explícito:

> *"Nenhuma classe — apenas JSDoc typedef + função de validação."*

O §2 de `packages/cli/docs/desacoplamento-pragmatico.md` ancora o princípio:

> *"Estilo funcional, zero classe nova. Port = @typedef (JSDoc) + função assert*
> de validação. Adapter = módulo/objeto. Wiring = factory function, nunca
> new Service(...)."*

---

## 4. Regras práticas `[MOLDE]`

### O que fazer

- **Port = `@typedef` JSDoc.** Liste propriedades e assinaturas de método como
  `@property`. O typedef é o contrato; consumidores e adapters se referem a ele.
- **Port = função `assert*` fail-loud.** Valida que o objeto recebido tem
  todas as propriedades/métodos obrigatórios. Erro descritivo, lista o que
  falta, lançada no ponto de wiring (não no meio de um caso de uso).
- **Adapter = objeto literal ou módulo.** Se o adapter precisa de estado, ele
  recebe o estado via closure da factory — não via `this`.
- **Wiring = factory `create*`.** Recebe dependências como objeto, retorna o
  adapter pronto. É o ponto onde o `assert*` do port é invocado.
- **Módulos exportam funções.** Caso geral: `export function doThing(...)`.
  O file-system routing do `_engine/discover.mjs` já trata cada arquivo como
  registro — factory tree seria redundante.

### O que NÃO fazer

- **NÃO introduzir `class` nova** para port/adapter/service sem justificativa
  explícita (e preferência por issue de arquitetura).
- **NÃO usar `new Service(...)`** no ponto de consumo. O consumo chama a
  factory ou recebe o adapter já injetado.
- **NÃO misturar dialetos** no mesmo módulo. Se o arquivo já tem classes
  históricas, não adicione mais — migre quando tocar nele por outro motivo.
- **NÃO reificar o contrato em runtime** com `instanceof` ou marcação de
  classe. O `assert*` é a única fonte de verdade.

---

## 5. Exemplos reais `[ESPECÍFICO — senescal]`

### 5.1 Port com typedef + assert — `ReleaseTarget.mjs`

O typedef descreve o contrato (propriedades + assinaturas):

```js
/**
 * @typedef {Object} ReleaseTarget
 * @property {string} slug      — identificador curto ('npm', 'wrangler')
 * @property {string} name      — nome legível
 * @property {(dir: string) => boolean} detect
 * @property {(dir: string) => string[]} validateManifest
 * @property {(dir: string) => string} readVersion
 * @property {(dir: string, version: string) => void} writeVersion
 * @property {(dir: string, log: object) => void} build
 * @property {(dir: string, opts: {...}) => { published: boolean, registryUrl?: string }} publish
 */
```

A função `assertTarget` valida fail-loud no wiring:

```js
export function assertTarget(obj) {
  if (!obj || typeof obj !== 'object') {
    throw new Error('assertTarget: objeto inválido (null ou não-objeto)');
  }
  const requiredMethods = ['detect', 'validateManifest', 'readVersion',
                           'writeVersion', 'build', 'publish'];
  const requiredProps = ['slug', 'name'];
  const missing = [];
  for (const prop of requiredProps) {
    if (typeof obj[prop] !== 'string' || !obj[prop]) missing.push(`propriedade string '${prop}'`);
  }
  for (const method of requiredMethods) {
    if (typeof obj[method] !== 'function') missing.push(`método '${method}'`);
  }
  if (missing.length > 0) {
    throw new Error(
      `ReleaseTarget '${obj?.slug ?? '?'}' incompleto — faltam: ${missing.join(', ')}\n` +
      'Implemente todos os métodos do contrato antes de registrar o adaptador.'
    );
  }
  return obj;
}
```

O adapter `npm` (em `src/release/lib/targets/npm.mjs`) é um **objeto literal**
que a factory de registry recebe e passa pelo `assertTarget` — nunca um
`class NpmTarget implements ReleaseTarget`.

### 5.2 Factory function — `session-registry.mjs`

O port `SessionRegistry` é typedef (register/list/isActive/remove/assignRoundRobin).
O adapter `JsonFileSessionRegistry` é uma das raras classes históricas — mas o
**ponto de entrada** dos consumidores é a **factory**, não o construtor:

```js
export function createSessionRegistry(rootPath, config, opts = {}) {
  return new JsonFileSessionRegistry({
    filePath: sessionsFilePath(rootPath),
    personaSource: new ConfigPersonaSource(config),
    ...opts,
  });
}
```

Consumidores chamam `createSessionRegistry(rootPath, ctx.config)` — nunca
`new JsonFileSessionRegistry({...})`. A factory é o contrato público; o
construtor é detalhe interno do adapter (e poderia ser substituído por objeto
literal amanhã sem quebrar ninguém).

### 5.3 Módulo que é só função — `discover.mjs`

O file-system routing não tem classe, não tem factory, não tem registro
manual:

```js
// _engine/discover.mjs
// "Nenhum registro manual. O arquivo existir é o registro."
export async function discoverSubcommands(domain, action) { ... }
```

O módulo exporta funções; o `_engine` as descobre pelo caminho. DI zero — o
file-system **é** o registry.

---

## 6. Como isso se replica em outros repos `[MOLDE]`

Receita mínima para adotar o princípio num repo Node ESM novo:

1. **Escolha um molde canônico.** Copie `ReleaseTarget.mjs` (port) e uma
   factory `create*` (wiring) para uma pasta `contracts/` do seu domínio.
2. **Documente a proibição.** Adicione uma linha no `CLAUDE.md` / `AGENTS.md`
   do repo: *"zero classe nova; port = typedef + assert; wiring = factory."*
   Agente novo lê antes de implementar.
3. **Gate no revisor.** O revisor (humano ou agente) bloqueia PR que introduz
   `class` sem justificativa — a mesma cobrança que se faz a `any` em
   TypeScript ou `git add -A` neste repo.
4. **Validação no wiring, não no consumo.** Cada factory chama o `assert*` do
   port antes de devolver o adapter. O ponto de wiring é o **único** lugar
   onde o contrato se verifica — consumidores confiam no resultado.
5. **Exceções são históricas, não contagiosas.** Se o repo já tem classes
   antigas (como `JsonFileSessionRegistry` aqui), não as refatore por esporte.
   Congele o estado atual e garanta que **nenhuma classe nova** aparece. O
   princípio vale pra frente, não pra trás.

Para o plano de execução deste repo (ordem de passos, hotspots de I/O, o que
foi cortado da visão maximalista), a fonte continua sendo
`packages/cli/docs/desacoplamento-pragmatico.md` — este doc consolida o
princípio, aquele doc dita o ritmo.

---

## 7. Referências cruzadas

- `packages/cli/docs/desacoplamento-pragmatico.md` — §2 (princípios adotados)
  e §4 (tabela do que foi cortado). Fonte canônica do plano de execução.
- `docs/arquitetura/visao-geral.md` — seção 4 lista este princípio entre os
  quatro invariantes canônicos.
- `docs/arquitetura/principios/port-adapter-functional.md` — **princípio
  irmão**: este doc dita o **dialeto** (typedef + assert, não classe); o de
  port-adapter dita **quando** e **onde** aplicar o dialeto para isolar I/O.
- `packages/cli/src/release/lib/contracts/ReleaseTarget.mjs` — molde de port.
- `packages/cli/src/agent/lib/session-registry.mjs` — molde de factory.
- `packages/cli/src/_engine/discover.mjs` — módulo que exporta função, sem
  registro manual.
