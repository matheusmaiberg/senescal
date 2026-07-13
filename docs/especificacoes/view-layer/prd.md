---
feature: "view-layer"
type: prd
title: "View Layer — camada de apresentação em componentes"
status: draft
owner: "Matheus Maiberg"
updated: "2026-07-13"
created: "2026-07-13"
scope: "packages/cli/src/lib/view.mjs + packages/cli/src/lib/colors.mjs + plugins piloto"
aliases: ["view-layer-prd"]
cssclasses: [spec, spec-prd]
tags: [spec, prd]
---

# PRD — View Layer

O output de cada comando do prismanage é montado à mão dentro de cada um dos ~99 plugins: colunas alinhadas na string, tags de status, agrupamento por categoria e árvore são reinventados caso a caso, e a única primitiva compartilhada é o `colors.mjs`. Esta feature extrai uma camada de apresentação reutilizável — componentes `table/group/tree/badges/kv/progress` sobre um sistema de tom semântico — de modo que o plugin descreva a view e um renderer central a desenhe nos três alvos (TTY colorido, pipe texto-puro, JSON), preservando o determinismo de output.

## 1. Problema e contexto
- 99 plugins, 99 dialetos de formatação; nenhum conceito compartilhado de tabela/árvore/badge.
- Inconsistência já visível: `agent check list` retorna dado estruturado **e** `details` renderizado; `github check milestones` joga o dado fora e retorna só strings.
- Desenho inline acoplado à cor: cada plugin decide `red/yellow` em vez de intenção semântica.

## 2. Objetivos e não-objetivos
- ✅ Kit `#lib/view` com componentes que retornam `string[]` (encaixa no `details` atual — retrocompatível).
- ✅ Camada de tom semântico (`danger/warn/ok/muted/accent`) sobre `colors.mjs`.
- ✅ Migrar 2 plugins piloto sem mudar o output funcional.
- ⛔ Não reescrever os 99 plugins nesta fase.
- ⛔ Não introduzir o descritor declarativo `view` + renderer central (é a Fase 2).

## 3. Estado atual (factual)
- `packages/cli/src/lib/colors.mjs` — 5 cores ANSI, TTY-aware. Única primitiva.
- Contrato de plugin: `run() → { ok, message, details[], ...dados }`; `details` são strings já desenhadas.
- Determinismo: cor só em TTY; pipe recebe texto puro; `--json` serializa o dado.

## 4. Solução proposta
Kit funcional em `packages/cli/src/lib/view.mjs`. Cada componente devolve `string[]` e respeita `useColor` do `colors.mjs`. Plugins passam a compor via componentes em vez de concatenar. Espelha a filosofia determinística já existente.

## 5. Requisitos
Ver [ears.md](ears.md) (`VIEW-001..008`).

## 6. Decisões pendentes (💬)
- Nenhuma bloqueante. Fase 2 (descritor declarativo) fica para milestone futuro.

## 7. Fases de entrega
- **Fase 1 (esta):** kit funcional retrocompatível + 2 pilotos. Additivo, seguro.
- **Fase 2 (futura):** descritor `view` declarativo + renderer central (JSON/Markdown de graça).

## 8. Riscos e mitigações
| Risco | Mitigação |
|---|---|
| Divergência de output no piloto | Snapshot plano antes/depois (TG-07) |
| Cor vazando em pipe | Componentes derivam de `useColor`; teste com `NO_COLOR`/não-TTY |

---
**Relacionados:** [ears.md](ears.md) · [tasks.md](tasks.md) · [status.md](status.md) · [decisions.md](decisions.md) · [context.md](context.md)
