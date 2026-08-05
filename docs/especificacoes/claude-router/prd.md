---
feature: "claude-router"
type: prd
title: "Claude Router — Proxy inteligente multi-provider com rate limiting, fallback e observabilidade — PRD"
status: draft
owner: "Matheus (orquestrador)"
updated: "2026-08-05"
created: "2026-08-05"
scope: "packages/cli/src/router/** + ~/.claude/router/**"
aliases: ["claude-router-prd"]
cssclasses: [spec, spec-prd]
tags: [spec, prd]
---

# PRD — Claude Router — Proxy inteligente multi-provider

## 1. Problema e contexto

### Dor real

Três sistemas paralelos tentam resolver multi-provider mas NÃO se conversam:

1. **Sistema A (scripts shell):** `~/.claude/bin/claude-pick`, `claude-use`, `~/.claude/providers/*.sh`
   - Funciona, mas é standalone (não integrado com prismanage)
   - Definições de provider duplicadas (`.sh` vs `providers.mjs`)

2. **Sistema B (VS Code profiles):** `packages/cli/src/lib/vscode-profiles.mjs`
   - Gera perfis que chamam `claude-claude`, `claude-kimi`, `claude-qwen` (NÃO EXISTEM)
   - Perfis quebrados → "Model not exist." em outros repos

3. **Sistema C (Prismanage registry):** `packages/cli/src/lib/providers.mjs`, `models.mjs`
   - Registry JavaScript canônico
   - `setup run providers` escreve `active.json` + `settings.json` env
   - Não gera scripts shell nem corrige VS Code profiles

### Quem sente?

- **Desenvolvedores multi-repo:** abrem outro repo, tentam usar Claude Code, recebem "Model not exist."
- **Usuários VS Code:** pressionam `ctrl+shift+1`, terminal abre com provider quebrado
- **Operadores:** sem visibilidade de rate limits, custos, fallbacks

### Por que agora?

- PR #400 merged (hooks modulares) — infraestrutura estável para adicionar router
- Milestone `providers/f1` (#28) existe mas está 0% completo
- Erros multi-repo estão bloqueando adoção do prismanage em outros projetos

## 2. Objetivos e não-objetivos

### Objetivos (com critério de sucesso mensurável)

| ID | Objetivo | Métrica | Target |
|---|---|---|---|
| O1 | Unificar 3 sistemas numa fonte única | % repos migrados | 100% em 3 meses |
| O2 | Proxy HTTP compatível com Anthropic Messages | Latência adicionada (p95) | < 10ms |
| O3 | Roteamento inteligente (rate limit, fallback) | Fallback success rate | > 90% |
| O4 | Circuit breaker por provider | Uptime | > 99.9% |
| O5 | Observabilidade (dashboard métricas) | Métricas expostas | requests, tokens, custos, rate limits |
| O6 | Backward compatibility | Feature flag | `CLAUDE_ROUTER_ENABLED` |
| O7 | Testes abrangentes | Coverage | > 80% |

### Não-objetivos (⛔)

- ⛔ Plugin system para providers custom (Fase 2, não bloqueia MVP)
- ⛔ UI web para dashboard (só JSON na Fase 1)
- ⛔ Prompt caching cross-provider (Fase 2)
- ⛔ Streaming com fallback mid-stream (Fase 2)
- ⛔ Suporte a protocolos não-Anthropic (OpenAI, Gemini)
- ⛔ Cluster mode (múltiplas instâncias)

## 3. Estado atual (factual, com base no código)

### Arquivos existentes

```
# Sistema A (scripts shell)
~/.claude/bin/claude-pick          # Seletor interativo (FUNCIONA)
~/.claude/bin/claude-use           # Troca direta (FUNCIONA)
~/.claude/providers/anthropic.sh   # Definições de provider
~/.claude/providers/kimi.sh
~/.claude/providers/qwen.sh
~/.claude/providers/zai.sh

# Sistema B (VS Code profiles)
packages/cli/src/lib/vscode-profiles.mjs  # Gera perfis quebrados (FUNÇÕES INEXISTENTES)

# Sistema C (Prismanage registry)
packages/cli/src/lib/providers.mjs        # Registry canônico (FUNCIONA)
packages/cli/src/lib/models.mjs           # Resolver de modelos (FUNCIONA)
packages/cli/src/lib/provider-probe.mjs   # Probe de conectividade (FUNCIONA)
packages/cli/src/lib/provider-env.mjs     # Semântica de env vars (FUNCIONA)
packages/cli/src/setup/run/providers.mjs  # Gera active.json + settings.json env (PARCIAL)
```

### Gaps

1. **VS Code profiles chamam funções inexistentes** (`claude-claude`, `claude-kimi`, `claude-qwen`)
2. **Scripts shell `.sh` não são gerados pelo prismanage** (são mantidos manualmente)
3. **Config duplicada** (`providers.mjs` vs `~/.claude/providers/*.sh`)
4. **Sem fallback automático** entre providers
5. **Sem circuit breaker** para providers indisponíveis
6. **Sem observabilidade** de rate limits, custos, latência
7. **Cada repo precisa rodar `setup run providers`** separadamente (não há config global)

## 4. Solução proposta

### Arquitetura: Claude Router

```
┌─────────────────────────────────────────────────────────────┐
│                    Claude Code (ou qualquer cliente)         │
│                    ANTHROPIC_BASE_URL=localhost:9191         │
└──────────────────────────┬──────────────────────────────────┘
                           │ API Anthropic Messages
                           ▼
┌─────────────────────────────────────────────────────────────┐
│                    🎯 Claude Router                          │
│                    http://localhost:9191                     │
│                                                              │
│  ┌────────────────────────────────────────────────────┐    │
│  │  Camadas de Decisão                                 │    │
│  │  1. Provider ativo (config)                        │    │
│  │  2. Modelo solicitado (alias → model ID)           │    │
│  │  3. Rate limits (anthropic-ratelimit-*)            │    │
│  │  4. Health/circuit breaker                         │    │
│  │  5. Context window (capacidade vs tokens)          │    │
│  │  6. Fallback chain                                 │    │
│  └────────────────────────────────────────────────────┘    │
│                                                              │
│  ┌────────────────────────────────────────────────────┐    │
│  │  Provider Registry (fonte única)                   │    │
│  │  ~/.claude/router/config.json                      │    │
│  └────────────────────────────────────────────────────┘    │
└──────────┬──────────┬──────────┬──────────┬────────────────┘
           │          │          │          │
           ▼          ▼          ▼          ▼
      ┌────────┐ ┌────────┐ ┌────────┐ ┌────────┐
      │ Qwen   │ │ Z.AI   │ │ Kimi   │ │Anthropic│
      └────────┘ └────────┘ └────────┘ └────────┘
```

### Componentes

1. **Router HTTP** (Node.js + Express/Fastify)
   - Escuta em `localhost:9191`
   - Proxy compatível com Anthropic Messages API
   - Streaming SSE nativo (passthrough)

2. **Model Resolver**
   - Lê `~/.claude/router/config.json`
   - Resolve alias (opus/sonnet/haiku) → model ID do provider ativo
   - Cache com TTL 60s

3. **Rate Limit Tracker**
   - Lê headers `anthropic-ratelimit-*` das respostas
   - Armazena em memória (por provider)
   - Expõe via `/metrics`

4. **Circuit Breaker**
   - Conta falhas consecutivas por provider
   - 3 falhas → open (60s timeout)
   - Half-open → 1 request de teste
   - Closed → reset contador

5. **Fallback Engine**
   - Config chain: `[qwen, zai, anthropic]`
   - Se provider falha, tenta próximo
   - Bufferiza request para retry

6. **Metrics Dashboard**
   - HTTP em `localhost:9192/metrics`
   - JSON com: requests, tokens, erros, latência, custos, rate limits
   - Persistência em `~/.claude/router/metrics.json`

### Padrão a espelhar

- **Ports & adapters:** `provider-probe.mjs` já usa factory pattern por protocol
- **Registry canônico:** `providers.mjs` é fonte única de dados (sem segredos)
- **Resolver puro:** `models.mjs` recebe `env` por parâmetro (hermético/testável)

## 5. Requisitos

### Funcionais

- **RF1:** Proxy HTTP compatível com Anthropic Messages (POST `/v1/messages`)
- **RF2:** Model resolution (alias → model ID) com cache
- **RF3:** Rate limit awareness (ler headers `anthropic-ratelimit-*`)
- **RF4:** Circuit breaker por provider (3 falhas → open 60s)
- **RF5:** Fallback chain automática
- **RF6:** Context window routing (escolhe provider com capacidade)
- **RF7:** Dashboard de métricas (JSON em `localhost:9192/metrics`)
- **RF8:** Config via `~/.claude/router/config.json` (hot reload)

### Não-funcionais

- **RNF1:** Latência adicionada < 10ms (p95)
- **RNF2:** Streaming SSE nativo (sem buffering)
- **RNF3:** Uptime > 99.9% (circuit breaker + fallback)
- **RNF4:** Router localhost-only (segurança)
- **RNF5:** API keys não logadas (redact)
- **RNF6:** Coverage > 80% (testes unitários + integração)

## 6. Decisões pendentes (💬)

- 💬 **D-01:** Porta default do router (9191 ou outra)?
- 💬 **D-02:** Framework HTTP (Express vs Fastify vs http nativo)?
- 💬 **D-03:** Persistência de métricas (JSON file vs SQLite)?
- 💬 **D-04:** Auto-start do router (systemd vs manual)?

## 7. Fases de entrega

### Fase 0 — Design (1 semana)

- Spec completa (prd, ears, tasks, tests, decisions, context, runbook)
- Decisões arquiteturais resolvidas
- Aprovação do plano

### Fase 1 — Core Router (2 semanas)

- Proxy HTTP básico
- Model resolution
- Testes unitários
- **Additivo (não quebra nada existente)**

### Fase 2 — Rate Limit + Circuit Breaker (1 semana)

- Rate limit tracking
- Circuit breaker
- Testes de integração
- **Additivo**

### Fase 3 — Fallback (1 semana)

- Fallback chain
- Context window routing
- Testes E2E
- **Additivo**

### Fase 4 — Dashboard (3 dias)

- Métricas HTTP
- Persistência
- **Additivo**

### Fase 5 — Integração Prismanage (1 semana)

- `setup run providers` gera config do router
- Watch de config (hot reload)
- **Afeta setup (mas backward compat)**

### Fase 6 — Migração (2 semanas)

- Scripts shell apontam para router
- VS Code profiles corrigidos
- Documentação de migração
- Feature flag `CLAUDE_ROUTER_ENABLED`
- **Afeta prod (mas com rollback fácil)**

### Fase 7 — Limpeza (3 dias)

- Remover arquivos antigos (`.sh` duplicados?)
- Atualizar docs
- **Afeta prod (mas só depois de 100% migrado)**

## 8. Riscos e mitigações

| Risco | Probabilidade | Impacto | Mitigação |
|---|---|---|---|
| Provider muda API | Baixa | Alto | Adapter pattern por provider |
| Rate limits muito restritivos | Média | Médio | Fallback chain + caching |
| Router vira single point of failure | Média | Alto | Circuit breaker + fallback para modo antigo |
| Performance degradation | Baixa | Médio | Profiling contínuo, streaming nativo |
| Config drift (config.json vs .sh) | Alta | Médio | Prismanage gera ambos a partir de fonte única |
| Migração lenta (usuários não atualizam) | Alta | Médio | Feature flag + docs claros + backward compat |

---
**Relacionados:** [ears.md](ears.md) · [tasks.md](tasks.md) · [status.md](status.md) · [decisions.md](decisions.md) · [context.md](context.md) · [runbook.md](runbook.md)
