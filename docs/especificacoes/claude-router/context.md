---
feature: "claude-router"
type: context
title: "Claude Router — Proxy inteligente multi-provider com rate limiting, fallback e observabilidade — Contexto"
updated: "2026-08-05"
created: "2026-08-05"
aliases: ["claude-router-context"]
cssclasses: [spec, spec-context]
tags: [spec, context]
---

# Claude Router — Contexto para o agente (onboarding)

## Leia primeiro (na ordem)

1. **[prd.md](prd.md)** — visão geral, objetivos, requisitos, fases
2. **[ears.md](ears.md)** — 57 requisitos numerados e testáveis (CR-001..CR-057)
3. **[tasks.md](tasks.md)** — 14 TGs em 7 fases, com rastreabilidade TG → EARS → arquivos
4. **[tests.md](tests.md)** — estratégia de testes, cenários detalhados
5. **`packages/cli/docs/providers.md`** — documentação atual do sistema multi-provider (3 sistemas paralelos)
6. **`packages/cli/src/lib/providers.mjs`** — registry canônico de providers (fonte de dados)
7. **`packages/cli/src/lib/models.mjs`** — resolver de modelos (alias → model ID)
8. **`packages/cli/src/lib/provider-probe.mjs`** — probe de conectividade (factory pattern)
9. **`~/.claude/providers/qwen.sh`** — exemplo de script shell de provider (Sistema A)
10. **`~/.claude/bin/claude-pick`** — seletor interativo de provider (Sistema A)

## Padrão a espelhar

### Ports & Adapters (factory pattern)

**Exemplo no repo:** `packages/cli/src/lib/provider-probe.mjs`

```javascript
// Factory: dispatch por protocol. Unknown protocol cai no adapter default (anthropic).
const fn = PROBES[provider.protocol] ?? PROBES.anthropic;
return fn(provider, { apiKey, timeoutMs });

const PROBES = {
  anthropic: probeAnthropicCompatible,
  // Futuro:
  // openai: probeOpenAI,
  // gemini: probeGemini,
};
```

**Como aplicar no router:**
- Router tem camadas (resolver, rate-limit, circuit-breaker, fallback)
- Cada camada é um módulo independente (adapter)
- Router orquestra as camadas (ports)
- Novo provider = nova entrada em `config.json` (zero código)
- Novo protocol = novo adapter (ex.: `probeOpenAI` no futuro)

### Registry canônico (fonte única de dados)

**Exemplo no repo:** `packages/cli/src/lib/providers.mjs`

```javascript
export const PROVIDERS = Object.freeze({
  anthropic: { protocol: 'anthropic', baseUrl: null, apiKeyEnv: 'ANTHROPIC_API_KEY', ... },
  qwen: { protocol: 'anthropic', baseUrl: 'https://...', apiKeyEnv: 'QWEN_API_KEY', ... },
  zai: { protocol: 'anthropic', baseUrl: 'https://...', apiKeyEnv: 'ZAI_API_KEY', ... },
  kimi-code: { protocol: 'anthropic', baseUrl: 'https://...', apiKeyEnv: 'KIMI_API_KEY', ... },
});
```

**Como aplicar no router:**
- `~/.claude/router/config.json` é a FONTE ÚNICA de config do router
- `providers.mjs` é a FONTE ÚNICA de dados de providers (bundled)
- `setup run providers` gera `config.json` a partir de `providers.mjs` (não duplica)
- Scripts shell `.sh` são DERIVADOS (gerados ou deprecados)

### Resolver puro (hermético e testável)

**Exemplo no repo:** `packages/cli/src/lib/models.mjs`

```javascript
// Recebe env por parâmetro (hermético/testável); resolve a chave em memória e nunca persiste.
export function resolveRoleModel(role, { config = {}, env = process.env } = {}) {
  const providers = resolveProviders(config);
  const provider = resolveProvider(defaultProvider, providers);
  const model = explicitModel ?? (alias ? resolveModel(provider, alias) : null);
  return { role, alias, providerId, model, ... };
}
```

**Como aplicar no router:**
- `resolveModel(request, config)` é PURO (recebe config, não lê disco)
- `RateLimitTracker.updateFromHeaders(providerId, headers)` é PURO (recebe headers)
- `CircuitBreaker.recordFailure(providerId)` é PURO (recebe providerId)
- I/O controlado em módulos específicos (config.mjs, metrics.mjs, proxy.mjs)

## Glossário do domínio

- **Provider** — endpoint compatível com API Anthropic Messages (Qwen, Z.AI, Kimi, Anthropic oficial)
- **Alias** — nome simbólico de modelo (opus, sonnet, haiku) mapeado para model ID do provider
- **Model ID** — identificador real do modelo no provider (ex.: `qwen3.8-max-preview`, `glm-5.2`)
- **Rate limit** — limite de requests/tokens por provider (lido de headers `anthropic-ratelimit-*`)
- **Circuit breaker** — padrão de resiliência (closed → open → half-open) para providers indisponíveis
- **Fallback chain** — lista ordenada de providers para tentar em caso de falha (ex.: `[qwen, zai, anthropic]`)
- **Context window** — janela de contexto do modelo (em tokens, ex.: 200k, 1M)
- **Streaming SSE** — Server-Sent Events (stream de chunks `event: content_block_delta`)
- **Hot reload** — recarregar config sem restart do router (via `fs.watch`)
- **Feature flag** — flag `CLAUDE_ROUTER_ENABLED` para ativar/desativar router (backward compat)

### Termos que confundem

- **`active.json` vs `config.json`** — `active.json` é o marcador antigo (`.claude/providers/active.json`); `config.json` é a config nova do router (`~/.claude/router/config.json`). Na migração, `config.json` vira fonte única, `active.json` vira derivado.
- **`providers.mjs` vs `~/.claude/providers/*.sh`** — `providers.mjs` é o registry JavaScript (canônico); `.sh` são scripts shell standalone (Sistema A, duplicado). Na migração, `.sh` são deprecados ou gerados a partir de `providers.mjs`.
- **`claude-pick` vs `claude-router`** — `claude-pick` é o seletor interativo antigo (Sistema A); `claude-router` é o wrapper novo que checa se router está rodando e usa ele (ou fallback para `claude-pick`).
- **`ANTHROPIC_BASE_URL` (antigo) vs `localhost:9191` (novo)** — antigo aponta direto para provider (ex.: `https://token-plan.ap-southeast-1.maas.aliyuncs.com/apps/anthropic`); novo aponta para router local (`http://localhost:9191`), que roteia para provider.

## Invariantes inquebráveis

1. **Zero segredos em logs/métricas** — API keys NUNCA são logadas (redact). Métricas expõem contadores, não valores.
2. **Zero `if (provider === 'qwen')`** — adapter pattern. Novo provider = nova entrada em `config.json` (zero código).
3. **Zero dependência circular** — módulos do router são independentes (resolver, rate-limit, circuit-breaker, fallback, context-window, metrics, config). Router orquestra, não acopla.
4. **Zero buffering de streaming** — SSE passthrough nativo (sem acumular chunks em memória).
5. **Zero quebra de backward compat** — feature flag `CLAUDE_ROUTER_ENABLED` (default false na Fase 1-5). Sistemas antigos continuam funcionando durante migração.
6. **Config é fonte única** — `~/.claude/router/config.json` é a verdade. `active.json` e `.sh` são derivados (ou deprecados).
7. **localhost-only** — router escuta apenas em `127.0.0.1` (não exposto na rede). Segurança por design.
8. **Funções puras onde possível** — resolver, rate-limit, circuit-breaker são puros (recebe input, retorna output, sem side effects). I/O controlado em módulos específicos (config, metrics, proxy).

## Do / Don't

### Do ✅

- ✅ Usar adapter pattern para providers (factory, zero `if provider ===`)
- ✅ Funções puras (recebe config/env por parâmetro, não lê disco)
- ✅ I/O controlado em módulos específicos (config.mjs, metrics.mjs, proxy.mjs)
- ✅ Logs estruturados (JSON) com redact de secrets
- ✅ Testes unitários para funções puras, integração para módulos compostos
- ✅ Feature flag para backward compat (migração lenta)
- ✅ Documentar decisões em `decisions.md` (ADR-lite)
- ✅ Atualizar `status.md` a cada TG (estado vivo)

### Don't ❌

- ❌ Hardcode provider names no código (`if (provider === 'qwen')`)
- ❌ Logar API keys (mesmo em debug)
- ❌ Bufferizar streaming SSE (passthrough nativo)
- ❌ Dependências externas desnecessárias (http nativo na Fase 1)
- ❌ Quebrar backward compat sem feature flag
- ❌ Duplicar config (`providers.mjs` vs `.sh` vs `config.json`)
- ❌ Ignorar rate limits (sempre ler headers `anthropic-ratelimit-*`)
- ❌ Ignorar circuit breaker (sempre checar state antes de rotear)
- ❌ Ignorar fallback chain (sempre tentar próximo provider em caso de falha)
- ❌ Escrever métricas em disco a cada request (persiste a cada 60s, best-effort)

## Comandos úteis

```bash
# Typecheck
cd packages/cli && pnpm exec tsc --noEmit

# Testes do router (quando implementado)
cd packages/cli && node --test test/router/*.test.mjs

# Coverage
cd packages/cli && c8 --reporter=text --reporter=html node --test test/router/*.test.mjs

# Verificar providers (comando existente)
prismanage agent check providers

# Verificar providers com ping (comando existente)
prismanage agent check providers --ping

# Setup providers (comando existente, será alterado)
prismanage setup run providers --provider qwen --dry-run

# Validar spec
prismanage docs check conventions
```

## Links externos

- **Anthropic Messages API** — https://docs.anthropic.com/en/api/messages
- **Qwen API (Token Plan)** — https://help.aliyun.com/zh/model-studio/ (docs em chinês)
- **Z.AI API** — https://docs.z.ai/api/anthropic (Anthropic-compatible)
- **Kimi API** — https://platform.moonshot.cn/docs (Anthropic-compatible)
- **Node.js fetch** — https://nodejs.org/api/globals.html#fetch
- **Node.js http** — https://nodejs.org/api/http.html
- **Node.js test runner** — https://nodejs.org/api/test.html
- **Circuit Breaker pattern** — https://martinfowler.com/bliki/CircuitBreaker.html
- **Server-Sent Events** — https://developer.mozilla.org/en-US/docs/Web/API/Server-sent_events

## Fonte de verdade

**Quando doc e código divergem:**

- **Código é fonte de verdade** para comportamento runtime (como router funciona)
- **Spec (prd/ears/tasks) é fonte de verdade** para intenção (o que router deve fazer)
- **`decisions.md` é fonte de verdade** para decisões arquiteturais (por que fizemos assim)
- **`status.md` é fonte de verdade** para estado atual (onde estamos)

**Arquivos canônicos:**

- Registry de providers: `packages/cli/src/lib/providers.mjs`
- Resolver de modelos: `packages/cli/src/lib/models.mjs`
- Config do router: `~/.claude/router/config.json` (quando implementado)
- Métricas do router: `~/.claude/router/metrics.json` (quando implementado)

## Arquitetura dos 3 sistemas atuais (a unificar)

```
┌─────────────────────────────────────────────────────────────┐
│                    Sistema A (scripts shell)                 │
│                    ~/.claude/bin/ + ~/.claude/providers/*.sh │
│                                                              │
│  claude-pick → source qwen.sh → provider_activate() → claude│
│  claude-use qwen → source qwen.sh → provider_activate()     │
│                                                              │
│  ✅ FUNCIONA (standalone)                                    │
│  ❌ Não integrado com prismanage                             │
│  ❌ Definições duplicadas (.sh vs providers.mjs)             │
└─────────────────────────────────────────────────────────────┘

┌─────────────────────────────────────────────────────────────┐
│                    Sistema B (VS Code profiles)              │
│                    packages/cli/src/lib/vscode-profiles.mjs  │
│                                                              │
│  Gera perfis: (Anthropic), (Kimi), (Z.AI), (Qwen)           │
│  Comandos: claude-claude, claude-kimi, claude-qwen           │
│                                                              │
│  ❌ QUEBRADO (funções claude-* NÃO EXISTEM)                  │
│  ❌ Perfis não funcionam → "Model not exist."                │
└─────────────────────────────────────────────────────────────┘

┌─────────────────────────────────────────────────────────────┐
│                    Sistema C (Prismanage registry)           │
│                    packages/cli/src/lib/providers.mjs        │
│                                                              │
│  PROVIDERS (frozen) → registry canônico                      │
│  setup run providers → active.json + settings.json env       │
│                                                              │
│  ✅ FUNCIONA (registry, resolver, probe)                     │
│  ⚠️ PARCIAL (não gera scripts shell, não corrige VS Code)   │
└─────────────────────────────────────────────────────────────┘

┌─────────────────────────────────────────────────────────────┐
│                    Claude Router (proposto)                  │
│                    packages/cli/src/router/**                │
│                    ~/.claude/router/config.json              │
│                                                              │
│  Proxy HTTP localhost:9191 → roteia para provider            │
│  Camadas: resolver, rate-limit, circuit-breaker, fallback    │
│  Dashboard: localhost:9192/metrics                           │
│                                                              │
│  ✅ Unifica A + B + C numa fonte única                       │
│  ✅ Adiciona rate limit, circuit breaker, fallback           │
│  ✅ Observabilidade (métricas, logs)                         │
│  ✅ Backward compat (feature flag)                           │
└─────────────────────────────────────────────────────────────┘
```

## Fluxo de request (proposto)

```
Claude Code
  ↓ POST /v1/messages (model: "opus", messages: [...])
  ↓ ANTHROPIC_BASE_URL=http://localhost:9191
  ↓
Claude Router (localhost:9191)
  ↓ 1. Model Resolution
  ↓    alias "opus" → provider "qwen", model "qwen3.8-max-preview"
  ↓ 2. Rate Limit Check
  ↓    qwen.remaining: 57 (>= threshold 5) → OK
  ↓ 3. Circuit Breaker Check
  ↓    qwen.state: closed → OK
  ↓ 4. Context Window Check
  ↓    tokens: 150k, qwen.contextWindow: 200k (>= 180k) → OK
  ↓ 5. Forward Request
  ↓    POST https://token-plan.ap-southeast-1.maas.aliyuncs.com/apps/anthropic/v1/messages
  ↓    model: "qwen3.8-max-preview", messages: [...]
  ↓ 6. Receive Response
  ↓    status: 200, body: {...}, headers: {anthropic-ratelimit-*}
  ↓ 7. Update Metrics
  ↓    rateLimitTracker.updateFromHeaders('qwen', headers)
  ↓    metrics.recordRequest('qwen', tokensIn, tokensOut, latencyMs, costUsd)
  ↓ 8. Return Response
  ↓    status: 200, body: {...}, headers: {...}
  ↓
Claude Code
  ← Response (status 200, body {...})
```

## Fluxo de fallback (proposto)

```
Claude Code → Router
  ↓ 1. Model Resolution → provider "qwen"
  ↓ 2. Rate Limit Check → qwen.remaining: 3 (< threshold 5) → THROTTLED
  ↓ 3. Fallback Engine → tenta próximo na chain: [zai, anthropic]
  ↓ 4. Rate Limit Check → zai.remaining: 28 (>= 5) → OK
  ↓ 5. Circuit Breaker Check → zai.state: closed → OK
  ↓ 6. Forward Request → zai
  ↓ 7. Receive Response → zai 200 OK
  ↓ 8. Update Metrics → fallbacks_triggered: 1
  ↓ 9. Return Response → Claude Code
```

## Fluxo de circuit breaker (proposto)

```
Request → Router → provider "qwen"
  ↓ provider retorna 500 (Internal Server Error)
  ↓ circuitBreaker.recordFailure('qwen') → failures: 1
  ↓ retorna 500 para cliente

Request → Router → provider "qwen"
  ↓ provider retorna 500
  ↓ circuitBreaker.recordFailure('qwen') → failures: 2
  ↓ retorna 500 para cliente

Request → Router → provider "qwen"
  ↓ provider retorna 500
  ↓ circuitBreaker.recordFailure('qwen') → failures: 3 (>= threshold)
  ↓ circuitBreaker.state('qwen') → 'open'
  ↓ retorna 500 para cliente

Request → Router → provider "qwen"
  ↓ circuitBreaker.canRequest('qwen') → false (state: open)
  ↓ Fallback Engine → tenta próximo: [zai, anthropic]
  ↓ retorna resposta de zai ou anthropic

(Aguarda 60s)

Request → Router → provider "qwen"
  ↓ circuitBreaker.state('qwen') → 'half-open' (após 60s)
  ↓ Tenta request de teste → qwen
  ↓ SE qwen retorna 200 → circuitBreaker.state('qwen') → 'closed'
  ↓ SE qwen retorna 500 → circuitBreaker.state('qwen') → 'open' (reset timer)
```
