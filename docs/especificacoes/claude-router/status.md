---
feature: "claude-router"
type: status
title: "Claude Router — Proxy inteligente multi-provider com rate limiting, fallback e observabilidade — Status"
status: draft
owner: "Matheus (orquestrador)"
updated: "2026-08-05"
created: "2026-08-05"
branch: "i409-claude-router-proxy-inteligente"
prefix: "CR"
issue: "409"
milestone: "providers/f1"
depends_on: []
required_by: []
aliases: ["claude-router-status"]
cssclasses: [spec, spec-status]
tags: [spec, status]
---

# Claude Router — STATUS (estado vivo)

## TL;DR

Spec completa (8 arquivos) preenchida e pronta para revisão. PRD, EARS (57 requisitos), tasks (14 TGs), tests, decisions, context, runbook — tudo documentado. Aguardando aprovação para criar issues e iniciar implementação. Maior bloqueador: decisões D-01..D-04 (porta, framework, persistência, auto-start).

## Feito ✅

- [x] Scaffold da spec criado (`prismanage docs make spec claude-router`) — 8 arquivos
- [x] PRD preenchido (visão, objetivos, requisitos, fases, riscos)
- [x] EARS preenchido (57 requisitos numerados e testáveis)
- [x] Tasks preenchido (14 TGs em 7 fases, com rastreabilidade TG → EARS → arquivos)
- [x] Tests preenchido (estratégia, cobertura por requisito, cenários detalhados)
- [x] Decisions preenchido (4 decisões pendentes D-01..D-04)
- [x] Context preenchido (arquivos-chave, padrão a espelhar, glossário, invariantes)
- [x] Runbook preenchido (env vars, deploy, rollback, monitoramento, migração)

## Em progresso 🔄

- [~] Revisão da spec — Matheus (orquestrador) · aguardando leitura e aprovação
- [~] Decisões D-01..D-04 — pendentes de discussão · bloqueiam início da implementação

## Falta ⏳

- [ ] Criar issues GitHub (1 umbrella + 14 sub-issues, uma por TG) — depende aprovação da spec
- [ ] TG-00 — Fundação (tipos, config, testes scaffold) — additivo
- [ ] TG-01 — Proxy HTTP básico — additivo
- [ ] TG-02 — Streaming SSE nativo — additivo
- [ ] TG-03 — Model resolver — additivo
- [ ] TG-04 — Rate limit tracker — additivo
- [ ] TG-05 — Circuit breaker — additivo
- [ ] TG-06 — Fallback engine — additivo
- [ ] TG-07 — Context window routing — additivo
- [ ] TG-08 — Metrics server — additivo
- [ ] TG-09 — Config generator — afeta setup (backward compat)
- [ ] TG-10 — Feature flag + backward compat — afeta setup
- [ ] TG-11 — Scripts shell → router — afeta prod (com rollback)
- [ ] TG-12 — VS Code profiles → router — afeta prod (com rollback)
- [ ] TG-13 — Remover arquivos antigos — afeta prod (só depois de 100% migrado)
- [ ] TG-14 — Documentação final — additivo

## Bloqueado 🚫

- 🚫 Início da implementação — bloqueado por decisões D-01..D-04 (porta, framework, persistência, auto-start)
- 🚫 TG-11..TG-13 (migração) — bloqueado por TG-10 (feature flag)

## Dependências

- **Depende de (upstream):** Nenhum (feature greenfield)
- **É dependência de (downstream):** Milestone `providers/f1` (#28) — esta spec é o principal deliverable

## Como retomar (próximo passo concreto)

1. **Ler os 8 arquivos da spec** (prd, ears, tasks, tests, decisions, context, runbook)
2. **Discutir decisões D-01..D-04** (porta, framework, persistência, auto-start)
3. **Aprovar spec** (ou pedir ajustes)
4. **Criar issues GitHub** (1 umbrella + 14 sub-issues)
5. **Iniciar TG-00** (fundação: tipos, config, testes scaffold)

Comando para criar issues:
```bash
prismanage github make issue --title "Claude Router — Proxy inteligente multi-provider" \
  --body-file docs/especificacoes/claude-router/prd.md \
  --milestone 28 \
  --severity warn

# Depois criar sub-issues para cada TG (TG-00..TG-14)
prismanage github sync subtasks <umbrella-issue-N> --create "TG-00 — Fundação (tipos, config, testes scaffold)"
# ... repetir para TG-01..TG-14
```

## Verificação

- Spec: 8 arquivos criados e preenchidos ✅
- Requisitos: 57 (CR-001..CR-057) ✅
- TGs: 14 (TG-00..TG-14) ✅
- Testes: estratégia definida, cenários detalhados ✅
- Coverage target: > 80% ✅
- Build: N/A (spec ainda)
- Tests: N/A (spec ainda)

## Timeline

| Fase | Duração | Status |
|---|---|---|
| Fase 0 — Design | 1 semana | ✅ concluída (spec preenchida) |
| Fase 1 — Core Router | 2 semanas | ⏳ aguardando aprovação |
| Fase 2 — Rate Limit + Circuit Breaker | 1 semana | ⏳ |
| Fase 3 — Fallback | 1 semana | ⏳ |
| Fase 4 — Dashboard | 3 dias | ⏳ |
| Fase 5 — Integração Prismanage | 1 semana | ⏳ |
| Fase 6 — Migração | 2 semanas | ⏳ |
| Fase 7 — Limpeza | 3 dias | ⏳ |
| **Total** | **~8 semanas** | |

## Métricas de sucesso

- [ ] Latência adicionada < 10ms (p95)
- [ ] Uptime > 99.9%
- [ ] Fallback success rate > 90%
- [ ] Coverage > 80%
- [ ] 100% repos migrados em 3 meses
