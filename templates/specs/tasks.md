---
feature: "{feature}"
type: tasks
title: "{title} — Tasks"
status: draft        # draft | not-started | in-progress | blocked | shipped | done
updated: "{updated}" # YYYY-MM-DD (última edição)
created: "{created}" # YYYY-MM-DD (não muda)
prefix: "{prefix}"   # prefixo EARS, ex.: BE | PAY | ADM
aliases: ["{feature}-tasks"]
cssclasses: [spec, spec-tasks]
tags: [spec, tasks]
---
# Tasks — {title}

> **Template.** Plano de implementação em **grupos de tarefa (TG)**, em ordem de dependência,
> cada um mapeado a IDs `<PREFIX>-NNN` do [ears.md](ears.md). Apague esta citação ao preencher.

**Referências:** [prd.md](prd.md) · [ears.md](ears.md) · [status.md](status.md)

## Modelo de execução — waves por grupo de tarefa

Cada **TG** passa por 3 waves antes do próximo começar:
1. **Wave 1 — Teste:** escreve os testes a partir do EARS; devem falhar (impl ausente).
2. **Wave 2 — Implementação:** lê os testes + spec, implementa, roda `tsc -b` + testes até verde.
3. **Wave 3 — Revisão:** revisa o diff do grupo; corrige bloqueadores e re-roda.

Ao final: **Wave final — dois checkers em paralelo:** anti-pattern + bugs.

> **Commits semânticos graduais:** um commit por TG após a Wave 3 passar. Atualize o [status.md](status.md) a cada TG.

### Legenda de status
`[ ]` pendente · `[~]` em progresso · `[x]` concluído · `[!]` bloqueado

---

## Pré-requisitos / correções de spec
<!-- O que precisa estar resolvido antes de começar (tokens, decisões do dono, dados). -->

## FASE 1 — <nome>

### TG-01 — <título>  ·  EARS: <PREFIX>-NNN..
**Arquivos:** `<caminhos>`
- [ ] **Test:** <o que cobrir>
- [ ] **Impl:** <o que implementar>
- [ ] **Review:** <o que checar>

<!-- repetir TG-02, TG-03 ... em ordem de dependência -->

---

## Wave final — dois checkers
- [ ] **Anti-pattern checker** (`<dir>`): <focos>
- [ ] **Bugs checker** (`<dir>` + arquivos tocados): <focos>

## Definition of Done (feature)
- [ ] Todo requisito `<PREFIX>-NNN` do ears.md coberto por teste
- [ ] `tsc -b` limpo · suíte de testes verde · sem regressão
- [ ] Teste de **integração** do fluxo principal ponta-a-ponta (não só unidade)
- [ ] `status.md` atualizado e `decisions.md` registra as decisões tomadas
- [ ] `runbook.md` atualizado **se** a feature tocou deploy/infra/flag/secret/cron (senão, opcional)

## Rastreabilidade TG → EARS → arquivos

| TG | EARS | Arquivos | Pronto p/ buildar |
|----|------|----------|-------------------|
| TG-01 | <PREFIX>-NNN | `<caminho>` | ✅ agora / ⚠️ afeta prod / 🔒 bloqueado |
