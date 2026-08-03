# ADR 0001 — Personas com extends (herança de system prompts)

> **Status:** accepted
> **Data:** 2026-08-02
> **Decisores:** Matheus (orquestrador), Bruno Teixeira (implementor)
> **Issue:** [#355](https://github.com/matheusmaiberg/prismanage.ai/issues/355)

## Contexto

Os agents do prismanage (subagentes Claude Code) vivem em
`packages/cli/templates/claude/agents/*.md` e são provisionados no `.claude/agents/`
do projeto consumidor via `setup run claude`. Cada agent é um markdown com
frontmatter (`name`, `description`, `color`, `tools`, `prismanage_version`,
`agent_revision`) e um corpo em prosa que é o system prompt do agente.

Com o crescimento do pipeline (orquestrador, spec-planner, implementor,
reviewer, test-author, analista), o boilerplate comum foi duplicado entre os
arquivos:

- Todos repetem a seção "Leitura obrigatória" (`desacoplamento-pragmatico.md`).
- Todos repetem a "Regra de ambiguidade" (`prismanage github sync journal ... --actor <papel>`).
- Todos repetem convenções de commit/stage (`Nunca git add -A`, Conventional Commits).
- Implementor e reviewer mencionam ambos a divisão tripartida de papéis.

DRY violado: qualquer mudança nessas convenções exige editar 6 arquivos, com
risco de deriva. A solução é **herança entre personas**: uma pasta `_base/`
com personas-base (não standalone) e personas concretas que `extends:` uma
base, herdando corpo e metadados comuns.

## Decisão

Introduzir herança de personas com as seguintes regras canônicas (valem pra
sempre, não só pra esta feature):

| Campo        | Semântica    | Justificativa                                                                |
|--------------|--------------|------------------------------------------------------------------------------|
| `tools`      | **union**    | base define o mínimo; concreta pode expandir, nunca restringir (ISP)         |
| `description`| **override** | descrição é específica da persona concreta                                   |
| `color`      | **override** | cada persona tem sua cor própria                                             |
| `body`       | **prepend**  | base vem primeiro (contexto comum); concreta complementa/refina (DRY)        |
| `name`       | **override** | nome é identificador único                                                   |
| `extends`    | — (metadado) | resolvido em load-time; não aparece no output renderizado                    |
| demais campos do frontmatter | **override** | concreta vence; base é fallback                              |

**Restrições estruturais:**

1. **Sem ciclos:** `extends` não pode formar ciclos. Resolver lança se detectar
   ciclo (DFS com visited set).
2. **Profundidade máxima 1:** concreta → base. Bases NÃO extends outras bases
   (evita cascata frágil). Validar no loader.
3. **Namespace de base:** toda persona base tem nome começando com `_base/`
   (convenção). O loader identifica bases por esse prefixo.
4. **Bases não são renderizadas standalone:** `_base/*.md` não geram output em
   `.claude/agents/`. São só templates de herança.

**Consequências:**

- `templates/claude/personas/` vira a fonte da verdade de prompts.
- `templates/claude/agents/` permanece congelado na F3 (compat retro); F5 remove.
- `.claude/agents/` continua sendo o output renderizado — mas agora com extends
  resolvidos (corpo da base prepend + corpo da concreta).
- `agents.md` (índice auto-gerado) continua funcionando: varre `.claude/agents/`
  e lê frontmatter já resolvido.

## Mecanismo de merge (algoritmo)

```js
function mergePersona(base, concrete) {
  return {
    meta: {
      ...base.meta,
      ...concrete.meta,                             // override na maioria dos campos
      tools: union(base.meta.tools, concrete.meta.tools),  // union especial
      extends: undefined,                           // não propaga pro output
    },
    body: `${base.body}\n\n${concrete.body}`,       // prepend: base primeiro
  };
}
```

`union` é array sem duplicatas preservando ordem (base primeiro, concreta
depois nos itens novos).

## Arquivos-chave

- `packages/cli/src/lib/frontmatter.mjs` — parser compartilhado (DRY, extraído
  de `.claude/workflows/lib/instructions.mjs` com suporte a multi-line `|`
  adicionado pra personas).
- `packages/cli/src/lib/personas-loader.mjs` — lê personas do disco, parseia,
  cacheia.
- `packages/cli/src/lib/personas-resolver.mjs` — aplica extends em memória
  (puro, sem I/O).
- `packages/cli/src/setup/lib/personas-renderer.mjs` — orquestra
  load → resolve → aplica tokens → grava em `.claude/agents/`.
- `packages/cli/templates/claude/personas/_base/*.md` — bases compartilhadas.
- `packages/cli/templates/claude/personas/<concreta>.md` — personas com
  `extends: _base/<nome>`.

## Compatibilidade retro

Personas concretas **sem** `extends` funcionam exatamente como antes (o
resolver é um no-op). A F3 é 100% aditiva.

## Consequências negativas

- Complexidade adicional no provisionamento (um passo a mais: load → resolve
  → render). Mitigado pelo renderer ser um módulo puro com testes próprios.
- Bases e concretas podem derivar (base muda, concreta não atualiza). Mitigado
  pelo corpo da base ser curto e focado em convenções imutáveis.
