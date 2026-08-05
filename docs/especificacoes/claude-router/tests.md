---
feature: "claude-router"
type: tests
title: "Claude Router — Proxy inteligente multi-provider com rate limiting, fallback e observabilidade — Testes"
updated: "2026-08-05"
created: "2026-08-05"
aliases: ["claude-router-tests"]
cssclasses: [spec, spec-tests]
tags: [spec, tests]
---

# Testes — Claude Router

**Referências:** [prd.md](prd.md) · [ears.md](ears.md) · [tasks.md](tasks.md)

## Estratégia

Abordagem **pirâmide de testes** com foco em integração:

1. **Unitários (70%)** — funções puras (resolver, config, rate-limit, circuit-breaker)
   - Rápidos (< 100ms total)
   - Sem I/O (mock de rede, filesystem)
   - Cobrem branches e edge cases

2. **Integração (25%)** — módulos compostos (proxy + resolver + fallback)
   - Mock provider (http.createServer local)
   - Testa fluxo completo: request → router → provider → response
   - Streaming SSE (chunks em tempo real)

3. **E2E (5%)** — router real + Claude Code mock
   - Router escuta em porta efêmera
   - "Claude Code" envia request via fetch
   - Valida resposta + métricas

**Framework:** Node.js native test runner (`node --test`) — zero dependência externa.
**Mock de HTTP:** `http.createServer` (mock provider) + `fetch` nativo (cliente).
**Cobertura:** Istanbul/c8 — target > 80%.

## Cobertura por requisito

| Requisito | Tipo | Arquivo de teste | Status |
|---|---|---|---|
| CR-001..007 | integration | `test/router/proxy.test.mjs` | `[ ]` |
| CR-006 | integration | `test/router/stream.test.mjs` | `[ ]` |
| CR-008..012 | unit | `test/router/resolver.test.mjs` | `[ ]` |
| CR-013..017 | unit | `test/router/rate-limit.test.mjs` | `[ ]` |
| CR-018..024 | unit | `test/router/circuit-breaker.test.mjs` | `[ ]` |
| CR-025..029 | integration | `test/router/fallback.test.mjs` | `[ ]` |
| CR-030..034 | unit | `test/router/context-window.test.mjs` | `[ ]` |
| CR-035..039 | integration | `test/router/metrics.test.mjs` | `[ ]` |
| CR-040, CR-043 | unit | `test/router/config.test.mjs` | `[ ]` |
| CR-041, CR-042 | integration | `test/router/config-writer.test.mjs` | `[ ]` |
| CR-044..046 | unit | `test/router/feature-flag.test.mjs` | `[ ]` |
| CR-046, CR-047 | e2e | `test/setup/run/claude-router.test.mjs` | `[ ]` |
| CR-046 | unit | `test/vscode-profiles.test.mjs` | `[ ]` (alterar) |
| CR-048..050 | load | `test/router/performance.test.mjs` | `[ ]` |
| CR-051..054 | unit | `test/router/security.test.mjs` | `[ ]` |
| CR-055..057 | integration | `test/router/logger.test.mjs` | `[ ]` |

## Comandos

```bash
# Todos os testes do router
cd packages/cli && node --test test/router/*.test.mjs

# Testes de um TG específico
cd packages/cli && node --test test/router/proxy.test.mjs

# Coverage
cd packages/cli && c8 --reporter=text --reporter=html node --test test/router/*.test.mjs

# Typecheck
cd packages/cli && pnpm exec tsc --noEmit

# Testes E2E (router real)
cd packages/cli && node --test test/router/e2e.test.mjs

# Testes de carga (100 requests concorrentes)
cd packages/cli && node --test test/router/performance.test.mjs
```

## Cenários de teste detalhados

### Proxy HTTP (TG-01)

```javascript
// Cenário 1: Request básico
// Mock provider retorna 200 com { content: [{ type: 'text', text: 'Hello' }] }
// Router forward request → provider → response volta para cliente
// Assert: status 200, body idêntico, headers forward

// Cenário 2: Request com erro do provider
// Mock provider retorna 500
// Router retorna 500 para cliente (passthrough de erro)

// Cenário 3: Timeout de conexão
// Mock provider demora 35s (> timeout 30s)
// Router retorna 504 Gateway Timeout

// Cenário 4: Provider indisponível
// Mock provider não escuta (ECONNREFUSED)
// Router retorna 502 Bad Gateway
```

### Streaming SSE (TG-02)

```javascript
// Cenário 1: Stream completo
// Mock provider envia 10 chunks SSE (event: content_block_delta)
// Router faz passthrough → cliente recebe 10 chunks em tempo real
// Assert: latência do primeiro chunk < 50ms, todos chunks recebidos

// Cenário 2: Stream com erro mid-stream
// Mock provider envia 5 chunks, depois fecha conexão
// Cliente recebe 5 chunks + event: error
// Assert: zero memory leak (buffer limpo)

// Cenário 3: Stream longo (1000 chunks)
// Mock provider envia 1000 chunks
// Router não acumula memória (< 10MB RSS)
```

### Model Resolver (TG-03)

```javascript
// Cenário 1: Alias resolution
// Config: qwen.models = { opus: 'qwen3.8-max', sonnet: 'qwen3.7-plus' }
// resolveModel({ model: 'opus' }, config) → { providerId: 'qwen', modelId: 'qwen3.8-max' }

// Cenário 2: Env override
// ANTHROPIC_MODEL='qwen-turbo'
// resolveModel(...) → modelId: 'qwen-turbo' (env vence config)

// Cenário 3: Header preference
// X-Provider-Preference: zai
// resolveModel(...) → providerId: 'zai'

// Cenário 4: Cache hit
// 1ª resolução: 5ms (lê config)
// 2ª resolução: < 1ms (cache hit)

// Cenário 5: Cache invalidation
// Config muda (configVersion incrementa)
// Próxima resolução lê config novo (não cache)
```

### Rate Limit (TG-04)

```javascript
// Cenário 1: Headers presentes
// Provider responde com anthropic-ratelimit-requests-remaining: 57
// rateLimitTracker.updateFromHeaders('qwen', headers)
// rateLimitTracker.getRateLimit('qwen') → { remaining: 57, limit: 60 }

// Cenário 2: Threshold atingido
// remaining: 3 (< threshold 5)
// rateLimitTracker.shouldThrottle('qwen', 5) → true

// Cenário 3: Headers ausentes
// Provider não envia headers de rate limit
// rateLimitTracker.shouldThrottle('qwen', 5) → false (sem dados = não bloqueia)

// Cenário 4: Retry-After
// Provider responde com retry-after: 30
// rateLimitTracker.getRateLimit('qwen') → { reset: now + 30s }
```

### Circuit Breaker (TG-05)

```javascript
// Cenário 1: 3 falhas → open
// circuitBreaker.recordFailure('qwen') x3
// circuitBreaker.getState('qwen') → { state: 'open', failures: 3 }

// Cenário 2: Open → canRequest false
// circuitBreaker.canRequest('qwen') → false

// Cenário 3: Open → half-open (após 60s)
// Aguarda 60s (setTimeout)
// circuitBreaker.getState('qwen') → { state: 'half-open' }

// Cenário 4: Half-open + falha → open
// circuitBreaker.recordFailure('qwen')
// circuitBreaker.getState('qwen') → { state: 'open', failures: 1 }

// Cenário 5: Half-open + sucesso → closed
// circuitBreaker.recordSuccess('qwen')
// circuitBreaker.getState('qwen') → { state: 'closed', failures: 0 }
```

### Fallback (TG-06)

```javascript
// Cenário 1: Provider primário falha → tenta próximo
// chain: [qwen, zai, anthropic]
// qwen retorna 500 → tenta zai → zai retorna 200 → usa zai
// metrics.fallbacks_triggered: 1

// Cenário 2: Todos falham → 503
// chain: [qwen, zai]
// qwen 500, zai 500 → retorna 503
// body: { attempted: ['qwen', 'zai'], errors: [...] }

// Cenário 3: Circuit open → pula provider
// circuitBreaker.getState('qwen') → 'open'
// FallbackEngine pula qwen, tenta zai direto

// Cenário 4: Rate limit < threshold → pula provider
// rateLimitTracker.shouldThrottle('qwen') → true
// FallbackEngine pula qwen, tenta zai
```

### Context Window (TG-07)

```javascript
// Cenário 1: Provider com capacidade suficiente
// request com 150k tokens
// qwen.contextWindow: 200k (>= 180k) → capaz
// zai.contextWindow: 200k (>= 180k) → capaz
// Ordena por rate limit → escolhe melhor

// Cenário 2: Provider sem capacidade
// request com 250k tokens
// qwen.contextWindow: 200k (< 300k) → incapaz
// anthropic.contextWindow: 1M (>= 300k) → capaz
// Escolhe anthropic

// Cenário 3: Nenhum provider capaz
// request com 2M tokens
// anthropic.contextWindow: 1M (< 2.4M) → incapaz
// Retorna 400: "No provider has sufficient context window"
```

### Métricas (TG-08)

```javascript
// Cenário 1: Request processado
// metrics.recordRequest('qwen', 1000, 500, 1200, 0.001)
// metrics.getMetrics() → providers.qwen.requests: 1, tokens_in: 1000, ...

// Cenário 2: GET /metrics
// fetch('http://localhost:9192/metrics')
// response: { providers: {...}, fallbacks_triggered: 0, ... }

// Cenário 3: Persistência
// Aguarda 60s
// Lê ~/.claude/router/metrics.json
// Contém métricas atualizadas

// Cenário 4: Reset
// POST /metrics/reset
// metrics.getMetrics() → todos contadores zerados
```

### Config (TG-09)

```javascript
// Cenário 1: Gera config
// generateRouterConfig('qwen', providers)
// Retorna config.json com schema correto

// Cenário 2: Merge com config existente
// config.json tem provider custom
// setup run providers --provider qwen → merge (não sobrescreve custom)

// Cenário 3: Hot reload
// fs.watch detecta mudança em config.json
// Router recarrega config (configVersion incrementa)
// Próximo request usa config novo
```

### Feature Flag (TG-10)

```javascript
// Cenário 1: Flag true
// CLAUDE_ROUTER_ENABLED=true
// setup run providers → gera config.json + settings.json com localhost:9191

// Cenário 2: Flag false (default)
// CLAUDE_ROUTER_ENABLED não setada
// setup run providers → gera só active.json (modo antigo)

// Cenário 3: Router não rodando
// CLAUDE_ROUTER_ENABLED=true mas router não responde
// Health check falha → log de aviso + fallback para modo antigo
```

## Fora de escopo (explícito)

- ❌ Integração real com providers (Qwen, Z.AI, Kimi, Anthropic) — coberta por testes manuais no runbook
- ❌ Testes de segurança (pentest, fuzzing) — router é localhost-only, risco baixo
- ❌ Testes de UI (dashboard web) — Fase 1 só tem JSON
- ❌ Testes de cluster (múltiplas instâncias) — fora de escopo da Fase 1

## Gaps conhecidos

- [ ] Testes de carga em Windows (performance pode diferir de Linux/Mac)
- [ ] Testes de hot reload em Windows (fs.watch tem comportamentos diferentes)
- [ ] Testes de streaming com providers reais (mock não replica latência real)
- [ ] Testes de memory leak em streams longos (> 1 hora)

## Critérios de aceitação

1. **Coverage > 80%** (Istanbul/c8)
2. **Todos requisitos CR-001..057** cobertos por pelo menos 1 teste
3. **Testes de integração** do fluxo principal (Claude Code → router → provider)
4. **Testes de carga** (100 requests concorrentes, latência < 10ms p95)
5. **Zero flaky tests** (testes determinísticos, sem race conditions)
6. **Testes rodam em < 30s** (unitários + integração)
7. **CI verde** (GitHub Actions roda testes em Windows/Mac/Linux)
