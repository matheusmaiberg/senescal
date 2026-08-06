---
feature: "claude-router"
type: decisions
title: "Claude Router — Proxy inteligente multi-provider com rate limiting, fallback e observabilidade — Decisões"
updated: "2026-08-05"
created: "2026-08-05"
aliases: ["claude-router-decisions"]
cssclasses: [spec, spec-decisions]
tags: [spec, decisions]
---

# Claude Router — Decisões (log ADR-lite)

## D-01 — Porta default do router
- **Data:** 2026-08-05
- **Tipo:** técnica
- **Status:** aceita ✅
- **Decisão:** Porta **9191** para o router (proxy) e **9192** para o dashboard de métricas.
- **Contexto / porquê:** O router precisa escutar em uma porta local. Qual porta usar? Opções: 9191 (sugestão inicial), 8080 (comum), 3000 (comum em dev).
- **Alternativas rejeitadas:**
  - 8080 — muito comum, pode conflitar com outros serviços
  - 3000 — muito comum em dev (Next.js, Express)
  - 5000 — usado por Flask, AirPlay
  - Aleatória — difícil de configurar, muda a cada restart
- **Impacto:** CR-001 (proxy), CR-035 (metrics), runbook.md (deploy), config.json (porta)
- **Recomendação:** `9191` para router, `9192` para metrics. Pouco comuns, fáceis de lembrar (9+1+9+1=20, 9+1+9+2=21).

## D-02 — Framework HTTP
- **Data:** 2026-08-05
- **Tipo:** técnica
- **Status:** aceita ✅
- **Decisão:** **http nativo** do Node.js (zero dependências) para a Fase 1.
- **Contexto / porquê:** Qual framework HTTP usar para o router? Opções: http nativo (Node.js), Express, Fastify, Koa.
- **Alternativas:**
  - **http nativo** — zero dependências, máximo controle, mais verboso. Bom para proxy simples.
  - **Express** — maduro, ecossistema grande, mas mais lento e pesado. Overkill para proxy.
  - **Fastify** — rápido, schema validation built-in, plugin system. Bom balanceamento.
  - **Koa** — moderno, async-first, mas ecossistema menor.
- **Impacto:** TG-01 (proxy), TG-08 (metrics), performance, dependências
- **Recomendação:** `http nativo` para Fase 1 (proxy simples, zero deps). Migrar para Fastify se precisar de plugins/middleware complexo na Fase 2.
- **Razão:** Router é basicamente um proxy (forward request/response). http nativo é suficiente e evita dependências. Se precisar de features avançadas (validation, serialization), migramos para Fastify depois (interface compatível).

## D-03 — Persistência de métricas
- **Data:** 2026-08-05
- **Tipo:** técnica
- **Status:** aceita ✅
- **Decisão:** **JSON file** em `~/.claude/router/metrics.json`, persistindo a cada 60s (best-effort).
- **Contexto / porquê:** Como persistir métricas entre restarts do router? Opções: JSON file, SQLite, in-memory (sem persistência).
- **Alternativas:**
  - **JSON file** — simples, legível, zero deps. Bom para Fase 1.
  - **SQLite** — robusto, queries, transações. Overkill para métricas simples.
  - **In-memory** — sem persistência (perde métricas em restart). Simples, mas não ideal.
  - **Redis** — rápido, distribuído. Overkill para localhost.
- **Impacto:** TG-08 (metrics), CR-038 (persistência), performance
- **Recomendação:** `JSON file` em `~/.claude/router/metrics.json`. Simples, legível, zero deps. Persiste a cada 60s (best-effort). Se precisar de queries complexas ou alta performance, migramos para SQLite depois.

## D-04 — Auto-start do router
- **Data:** 2026-08-05
- **Tipo:** técnica
- **Status:** aceita ✅
- **Decisão:** **Wrapper `claude`** (shell script que checa se o router está rodando e inicia se necessário) + documentação opcional de systemd/launchd para usuários avançados.
- **Contexto / porquê:** Como garantir que o router está rodando quando Claude Code precisa? Opções: manual (usuário inicia), systemd (Linux), launchd (Mac), PM2 (cross-platform), auto-start no `claude` wrapper.
- **Alternativas:**
  - **Manual** — usuário roda `claude-router start`. Simples, mas fácil de esquecer.
  - **systemd/launchd** — auto-start no boot. Robusto, mas requer setup (sudo, config).
  - **PM2** — process manager, auto-restart, logs. Cross-platform, mas dependência externa.
  - **Wrapper `claude`** — wrapper shell checa se router está rodando, inicia se não. Simples, cross-platform, zero setup.
- **Impacto:** TG-11 (scripts shell), runbook.md (deploy), UX
- **Recomendação:** `Wrapper claude` (TG-11) + documentação de systemd/launchd para usuários avançados. Wrapper é simples, cross-platform, zero setup. Usuário roda `claude` (wrapper) → wrapper checa router → inicia se necessário → exec claude real.
- **Razão:** Balanço entre simplicidade e robustez. Wrapper resolve 90% dos casos. Usuários avançados podem configurar systemd/launchd para auto-start no boot (documentado no runbook).

---

## Decisões tomadas (histórico)

### D-00 — Arquitetura geral do router
- **Data:** 2026-08-05
- **Tipo:** técnica
- **Status:** aceita
- **Decisão:** Router como proxy HTTP local (localhost-only) compatível com API Anthropic Messages, com camadas de decisão (model resolution, rate limit, circuit breaker, fallback, context window).
- **Contexto / porquê:** Unificar 3 sistemas paralelos (scripts shell, VS Code profiles, Prismanage registry) numa fonte única de verdade. Router é o ponto central que todos consomem.
- **Alternativas rejeitadas:**
  - **SDK router (biblioteca)** — cada cliente integra router no próprio código. Fragmentado, duplicação.
  - **Sidecar proxy (Envoy, Linkerd)** — robusto, mas overkill para localhost. Requer Docker/K8s.
  - **Browser extension** — não aplicável (Claude Code é CLI, não browser).
- **Impacto:** Toda a arquitetura do router (CR-001..057), tasks (TG-00..TG-14)

---

## Como adicionar nova decisão

Copie o template abaixo e adicione no topo (após as decisões pendentes):

```markdown
## D-NN — <título curto da decisão>
- **Data:** YYYY-MM-DD
- **Tipo:** técnica | dono/negócio
- **Status:** aceita | revisada por D-NN | pendente
- **Decisão:** <o que foi decidido, em uma frase>
- **Contexto / porquê:** <o problema e a razão da escolha>
- **Alternativas rejeitadas:** <opção A — por que não; opção B — por que não>
- **Impacto:** <arquivos/EARS/tasks afetados>
```
