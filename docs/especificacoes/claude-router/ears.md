---
feature: "claude-router"
type: ears
title: "Claude Router — Proxy inteligente multi-provider com rate limiting, fallback e observabilidade — EARS"
updated: "2026-08-05"
created: "2026-08-05"
prefix: "CR"
aliases: ["claude-router-ears"]
cssclasses: [spec, spec-ears]
tags: [spec, requirements]
---

# EARS — Claude Router — Proxy inteligente multi-provider

## Convenções

| Tipo EARS | Template |
|---|---|
| Ubíquo | "O sistema deve `<resposta>`" |
| Evento | "QUANDO `<gatilho>`, o sistema deve `<resposta>`" |
| Estado | "ENQUANTO `<estado>`, o sistema deve `<resposta>`" |
| Indesejado | "SE `<condição>`, o sistema deve `<resposta>`" |
| Opcional | "ONDE `<feature incluída>`, o sistema deve `<resposta>`" |

---

## 1. Proxy HTTP

**CR-001** — O sistema deve escutar em `http://localhost:9191` (configurável via `CLAUDE_ROUTER_PORT`).

**CR-002** — O sistema deve aceitar POST `/v1/messages` compatível com Anthropic Messages API.

**CR-003** — O sistema deve forward headers `x-api-key`, `anthropic-version`, `Content-Type` para o provider.

**CR-004** — O sistema deve forward body `model`, `messages`, `max_tokens`, `stream`, etc. para o provider.

**CR-005** — O sistema deve retornar resposta do provider (status, headers, body) para o cliente.

**CR-006** — QUANDO `stream: true` no request, o sistema deve suportar streaming SSE nativo (passthrough sem buffering).

**CR-007** — O sistema deve adicionar latência < 10ms (p95) para requests não-streaming.

---

## 2. Model Resolution

**CR-008** — O sistema deve ler config `~/.claude/router/config.json` (providers, models).

**CR-009** — O sistema deve resolver alias (opus/sonnet/haiku) → model ID do provider ativo.

**CR-010** — SE env `ANTHROPIC_MODEL` estiver setada, o sistema deve usá-la com precedência sobre config.

**CR-011** — SE header `X-Provider-Preference` estiver presente, o sistema deve usá-lo para selecionar provider.

**CR-012** — O sistema deve cachear resolução (TTL 60s, invalidado por mudança de config).

---

## 3. Rate Limit Awareness

**CR-013** — O sistema deve ler headers de resposta do provider: `anthropic-ratelimit-requests-limit`, `anthropic-ratelimit-requests-remaining`, `anthropic-ratelimit-tokens-limit`, `anthropic-ratelimit-tokens-remaining`, `anthropic-ratelimit-reset`, `retry-after`.

**CR-014** — O sistema deve armazenar rate limits em memória (por provider).

**CR-015** — ANTES de rotear, o sistema deve verificar se provider tem rate limit disponível.

**CR-016** — SE rate limit remaining < threshold (configurável, default 5), o sistema deve usar próximo provider na fallback chain.

**CR-017** — O sistema deve expor rate limits via dashboard `/metrics`.

---

## 4. Circuit Breaker

**CR-018** — O sistema deve contar falhas consecutivas por provider (status >= 500 ou timeout).

**CR-019** — QUANDO 3 falhas consecutivas ocorrem, o sistema deve abrir circuit breaker (state = 'open').

**CR-020** — ENQUANTO circuit breaker está 'open', o sistema deve NÃO rotear para provider por 60s (configurável).

**CR-021** — APÓS 60s, o sistema deve mudar para 'half-open' (permite 1 request de teste).

**CR-022** — SE request de teste falhar, o sistema deve voltar para 'open' (reset timer).

**CR-023** — SE request de teste passar, o sistema deve voltar para 'closed' (reset contador).

**CR-024** — O sistema deve expor circuit breaker state via dashboard `/metrics`.

---

## 5. Fallback Chain

**CR-025** — O sistema deve configurar fallback chain por capability (opus: [qwen, zai, anthropic]).

**CR-026** — SE provider primário falhar (erro 5xx, timeout, rate limit, circuit open), o sistema deve tentar próximo provider na chain.

**CR-027** — O sistema deve bufferizar request body para retry (não consumir stream do cliente).

**CR-028** — SE todos providers falharem, o sistema deve retornar 503 com detalhes (quais providers tentados, erros).

**CR-029** — O sistema deve contar fallback triggers e expor via `/metrics`.

---

## 6. Context Window Routing

**CR-030** — O sistema deve estimar tokens do request (contar tokens em `messages`).

**CR-031** — O sistema deve filtrar providers com `contextWindow >= tokens * 1.2` (margem de segurança).

**CR-032** — O sistema deve ordenar providers capazes por: rate limit disponível > custo > latência.

**CR-033** — O sistema deve rotear para o primeiro da lista ordenada.

**CR-034** — SE nenhum provider tem capacidade suficiente, o sistema deve retornar 400 com erro claro.

---

## 7. Dashboard de Métricas

**CR-035** — O sistema deve escutar em `http://localhost:9192` (configurável via `CLAUDE_ROUTER_METRICS_PORT`).

**CR-036** — O sistema deve expor endpoint GET `/metrics` retornando JSON com:
  - `providers`: {id: {requests, tokens_in, tokens_out, avg_latency_ms, errors, rate_limit_remaining, cost_usd}}
  - `fallbacks_triggered`: number
  - `circuit_breaker_open`: string[] (providers em estado 'open')
  - `cache_hit_rate`: number (0-1)
  - `uptime_seconds`: number

**CR-037** — O sistema deve atualizar métricas em tempo real (a cada request).

**CR-038** — O sistema deve persistir métricas em `~/.claude/router/metrics.json` (a cada 60s).

**CR-039** — O sistema deve permitir reset de métricas via POST `/metrics/reset` (opcional, autenticado).

---

## 8. Configuração

**CR-040** — O sistema deve ler arquivo `~/.claude/router/config.json` com schema:
  ```json
  {
    "providers": [{id, baseUrl, apiKeyEnv, contextWindow, models, limits, costPerToken}],
    "active": "qwen",
    "fallback": {opus: [...], sonnet: [...], haiku: [...]},
    "circuitBreaker": {failureThreshold: 3, resetTimeoutMs: 60000},
    "rateLimitThreshold": 5
  }
  ```

**CR-041** — QUANDO `prismanage setup run providers --provider <id>` é executado, o sistema deve gerar/atualizar `config.json`.

**CR-042** — O sistema deve watchar `config.json` (hot reload sem restart do router).

**CR-043** — O sistema deve validar schema na leitura (fail-fast se inválido).

---

## 9. Backward Compatibility

**CR-044** — O sistema deve suportar feature flag `CLAUDE_ROUTER_ENABLED` (default: false na Fase 1-5, true na Fase 6).

**CR-045** — SE `CLAUDE_ROUTER_ENABLED=false` ou router não estiver rodando, o sistema deve fallback para modo antigo (env vars diretas).

**CR-046** — O sistema deve permitir migração lenta (sistemas antigos continuam funcionando durante transição).

**CR-047** — O sistema deve fornecer documentação de migração passo-a-passo.

---

## 10. Performance

**CR-048** — O sistema deve suportar 100 requests concorrentes (em máquina local).

**CR-049** — O sistema deve usar < 100MB de memória em operação normal.

**CR-050** — O sistema deve usar conexões keep-alive com providers.

---

## 11. Segurança

**CR-051** — O sistema deve escutar apenas em `localhost` (não exposto na rede).

**CR-052** — O sistema deve NÃO logar API keys (redact em logs).

**CR-053** — O sistema deve validar input (rejeitar requests malformados).

**CR-054** — O sistema deve implementar rate limiting no próprio router (proteção contra abuso local).

---

## 12. Observabilidade

**CR-055** — O sistema deve gerar logs estruturados (JSON) para debug.

**CR-056** — O sistema deve implementar graceful shutdown (esperar requests em andamento antes de fechar).

**CR-057** — O sistema deve auto-restart em crash (via systemd/PM2/launchd).

---

## Rastreabilidade

| Requisito | Domínio | Arquivo(s) afetado(s) |
|---|---|---|
| CR-001..007 | Proxy HTTP | `packages/cli/src/router/proxy.mjs` |
| CR-008..012 | Model Resolution | `packages/cli/src/router/resolver.mjs` |
| CR-013..017 | Rate Limit | `packages/cli/src/router/rate-limit.mjs` |
| CR-018..024 | Circuit Breaker | `packages/cli/src/router/circuit-breaker.mjs` |
| CR-025..029 | Fallback | `packages/cli/src/router/fallback.mjs` |
| CR-030..034 | Context Window | `packages/cli/src/router/context-window.mjs` |
| CR-035..039 | Dashboard | `packages/cli/src/router/metrics.mjs` |
| CR-040..043 | Config | `packages/cli/src/router/config.mjs` |
| CR-044..047 | Backward Compat | `packages/cli/src/router/feature-flag.mjs` |
| CR-048..050 | Performance | `packages/cli/src/router/proxy.mjs` |
| CR-051..054 | Segurança | `packages/cli/src/router/security.mjs` |
| CR-055..057 | Observabilidade | `packages/cli/src/router/logger.mjs` |
