---
feature: "personas-registry"
type: tests
title: "Registry unificado de personas e roles — Testes"
updated: "2026-07-17"
created: "2026-07-17"
aliases: ["personas-registry-tests"]
cssclasses: [spec, spec-tests]
tags: [spec, tests]
---

# Testes — Registry unificado de personas e roles

**Referências:** [prd.md](prd.md) · [ears.md](ears.md) · [tasks.md](tasks.md)

## Estratégia

Predominam **testes unitários puros** (objetos literais, zero fs/git/config real),
espelhando o padrão já estabelecido em `packages/cli/test/roster.test.mjs` e
`packages/cli/test/personas.test.mjs`. A decisão central desta feature — projeções ==
behavior atual — exige um **snapshot fixture** colhido antes do refactor e afirmado
idêntico depois. Runner nativo `node --test` (sem vitest neste pacote).

Três eixos de teste:

1. **Equivalência (backward-compat)** — projeções deep-equal aos frozen objects de hoje;
   output de `agent check roster/persona` idêntico ao baseline.
2. **Extensibilidade** — adicionar papel só via config aparece em todos os consumidores
   com os atributos declarados.
3. **Validação** — schema rejeita entradas inválidas com mensagem acionável.

## Cobertura por requisito

| Requisito | Tipo | Arquivo de teste | Status |
|---|---|---|---|
| AP-009 | unit | `packages/cli/test/roles.test.mjs` (novo) | `[ ]` |
| AP-010 | unit | `packages/cli/test/roles.test.mjs` | `[ ]` |
| AP-011 | unit | `packages/cli/test/roles.test.mjs` | `[ ]` |
| AP-012 | unit | `packages/cli/test/roles.test.mjs` | `[ ]` |
| AP-013 | unit (snapshot) | `packages/cli/test/roles.test.mjs` (fixture inline) | `[ ]` |
| AP-014 | integration | `packages/cli/test/agent-check-roster.test.mjs` (estender) | `[ ]` |
| AP-015 | unit | `packages/cli/test/render-context.test.mjs` (estender) | `[ ]` |
| AP-016 | unit | `packages/cli/test/schema.test.mjs` (novo) | `[ ]` |
| AP-017 | unit | `packages/cli/test/schema.test.mjs` | `[ ]` |
| AP-018 | integration | `packages/cli/test/sync-journal.test.mjs`, `sync-state.test.mjs` (estender) | `[ ]` |
| AP-019 | integration | `packages/cli/test/setup-run-claude.test.mjs` (estender) | `[ ]` |

## Casos-chave (cada EARS ≥ 1 teste)

### Equivalência (AP-013, AP-014)
- Snapshot de `ROSTER` (6 entradas), `ACTORS` (6 entradas), `ROLE_VIEWS` (6 entradas) como
  objetos literais colhidos do código atual → `assert.deepEqual(projection, snapshot)`.
- `.prismanage/config.json` atual → `agent check roster --json` do pré vs pós (byte-a-byte
  onde possível; mesmas chaves/valores onde houver non-determinismo de ordenação).

### Extensibilidade (AP-011, AP-012)
- Config com `agents.roles.devops = {color:'teal', claudeAgent:'devops', kind:'llm',
  model:'sonnet', view:{order:['body','spec'], tail:{}}}` → `allRoles()` contém `devops` e
  cada projeção o inclui com os campos declarados.
- Persona só em `agents.personas.linter = {name:'X'}` (sem `agents.roles.linter`) →
  `getRoleSpec('linter')` devolve defaults seguros (sem cor, `kind:'llm'`, `DEFAULT_VIEW`),
  e `agent check roster` lista `linter` sem lançar.

### Schema (AP-016, AP-017)
- Accept: config atual (6 personas leves); persona leve `{name}`; persona completa
  `{name, githubLogin, tokenEnv}`.
- Reject (fail-loud, mensagem cita campo + papel): `{kind:'robot'}`; Persona sem `name`;
  Persona `{tokenEnv:'X'}` sem `githubLogin`; RoleSpec com `color: 42` (tipo errado).

### Enums derivados (AP-018)
- `sync journal --actor bogus` (papel inválido) → mensagem lista **exatamente**
  `Object.keys(allRoles())` com o config corrente; adicionar `agents.roles.devops` muda a
  mensagem sem diff em `journal.mjs`.

### Fix-hints (AP-019)
- `setup run claude` com `.claude/agents/foo.md` de cor divergente → fix_hint cita
  `agents.roles (.prismanage/config.json)`, **não** `lib/roster.mjs`.

## Comandos

```bash
# Todos os testes do pacote CLI
cd packages/cli && node --test

# Só os testes novos da feature
cd packages/cli && node --test test/roles.test.mjs test/schema.test.mjs

# Gate de specs
node packages/cli/bin/prismanage.mjs docs check conventions
```

## Fora de escopo (explícito)

- Performance de `resolveRoles()` sob config gigante — o número de papéis é O(unidades),
  não justifica benchmark; memoização por ref de cfg cobre o caso.
- Interação com f2 (test-author virando `.md` próprio) e f3 (quality-gate em `sh()`) —
  estas fases **consomem** o registry unificado, mas não são testadas aqui.
- Validação de **conteúdo** de `view.order` (nomes de seção existem no ContextPacket) —
  isso é responsabilidade de `lib/context/`, não do schema de roles.

## Gaps conhecidos

- [ ] Decidir se a fixture de snapshot fica inline no teste ou em
      `packages/cli/test/__fixtures__/roles-baseline.json` (preferir inline enquanto o
      tamanho é < 50 linhas).
- [ ] Confirmar que `humano` é estável como papel canônico em `allRoles()` — hoje ele
      aparece em `ACTORS`/`ROLE_VIEWS` mas não em `ROSTER`; o `RoleSpec` de `humano`
      precisa ter `kind:'human'` e `claudeAgent:null`, `color:null` (decisão em D-04).
