---
feature: "claude-router"
type: tasks
title: "Claude Router — Proxy inteligente multi-provider com rate limiting, fallback e observabilidade — Tasks"
status: draft
updated: "2026-08-05"
created: "2026-08-05"
prefix: "CR"
aliases: ["claude-router-tasks"]
cssclasses: [spec, spec-tasks]
tags: [spec, tasks]
---
# Tasks — Claude Router — Proxy inteligente multi-provider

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

- [ ] Decisões D-01..D-04 resolvidas (porta, framework, persistência, auto-start)
- [ ] Milestone `providers/f1` (#28) confirmado como casa das issues
- [ ] Branch base: `feat/issue-NN` cortada de `master`

---

## FASE 0 — Fundação (tipos, config, testes scaffold)

### TG-00 — Scaffold do router + tipos canônicos · EARS: CR-040, CR-043
**Arquivos:**
- `packages/cli/src/router/types.d.ts` (criar)
- `packages/cli/src/router/config.mjs` (criar)
- `packages/cli/src/router/constants.mjs` (criar)
- `packages/cli/test/router/config.test.mjs` (criar)

- [ ] **Test:** config loader lê JSON válido, rejeita inválido, valida schema
- [ ] **Impl:** tipos `RouterConfig`, `Provider`, `RateLimit`, `CircuitBreakerState`;
      `loadConfig()` com validação (fail-fast); `CONFIG_PATH = ~/.claude/router/config.json`;
      constantes `DEFAULT_PORT=9191`, `DEFAULT_METRICS_PORT=9192`, `DEFAULT_RATE_LIMIT_THRESHOLD=5`
- [ ] **Review:** tipos cobrem todos os campos do config.json do CR-040;
      validação rejeita provider sem `id`/`baseUrl`/`apiKeyEnv`/`models.default`;
      zero dependência interna (camada 0)

---

## FASE 1 — Core Router (proxy HTTP + model resolution)

### TG-01 — Proxy HTTP básico · EARS: CR-001, CR-002, CR-003, CR-004, CR-005, CR-007
**Arquivos:**
- `packages/cli/src/router/proxy.mjs` (criar)
- `packages/cli/src/router/server.mjs` (criar)
- `packages/cli/test/router/proxy.test.mjs` (criar)

- [ ] **Test:** mock provider (http.createServer) → proxy forward request → response volta;
      headers forward (x-api-key, anthropic-version); body forward (model, messages, max_tokens);
      latência adicionada < 10ms; status code do provider repassado
- [ ] **Impl:** `createProxyServer(config)` → http.Server; handler POST `/v1/messages`;
      forward headers + body; retorna resposta do provider; usa fetch nativo (Node 18+);
      escuta em `localhost:9191` (configurável)
- [ ] **Review:** zero buffering de body (passthrough);
      timeout de conexão com provider (30s default);
      tratamento de erro de rede (ECONNREFUSED, ETIMEDOUT) → 502

### TG-02 — Streaming SSE nativo · EARS: CR-006
**Arquivos:**
- `packages/cli/src/router/proxy.mjs` (alterar)
- `packages/cli/src/router/stream.mjs` (criar)
- `packages/cli/test/router/stream.test.mjs` (criar)

- [ ] **Test:** mock provider envia SSE chunks → proxy faz passthrough → cliente recebe chunks em tempo real;
      Content-Type: text/event-stream preservado; latência do primeiro chunk < 50ms;
      chunk `event: message_stop` encerra stream limpo
- [ ] **Impl:** detecta `stream: true` no body → usa `fetch` com `response.body` (ReadableStream);
      pipe nativo (sem buffer) do response stream do provider para o response do cliente;
      tratamento de erro mid-stream (provider cai → cliente recebe `event: error`)
- [ ] **Review:** zero acúmulo de memória em streams longos;
      backpressure respeitado (pipe nativo do Node);
      logs não ecoam body content (só metadata: event type, chunk count)

### TG-03 — Model resolver · EARS: CR-008, CR-009, CR-010, CR-011, CR-012
**Arquivos:**
- `packages/cli/src/router/resolver.mjs` (criar)
- `packages/cli/test/router/resolver.test.mjs` (criar)

- [ ] **Test:** alias "opus" → "qwen3.8-max-preview" (config qwen);
      alias "sonnet" → "qwen3.7-plus"; alias desconhecido → default;
      env `ANTHROPIC_MODEL` sobrescreve config;
      header `X-Provider-Preference: zai` seleciona provider;
      cache TTL 60s (2ª resolução < 1ms); mudança de config invalida cache
- [ ] **Impl:** `resolveModel(request, config)` → `{ providerId, modelId }`;
      lê `request.headers['x-provider-preference']` || `config.active`;
      resolve alias via `config.providers[id].models[alias]`;
      env `ANTHROPIC_MODEL` tem precedência; cache LRU com TTL 60s
- [ ] **Review:** função pura (recebe config, não lê disco);
      cache é invalidado por `configVersion` (mudança de config incrementa);
      fallback para `models.default` quando alias não encontrado

---

## FASE 2 — Rate Limit + Circuit Breaker

### TG-04 — Rate limit tracker · EARS: CR-013, CR-014, CR-015, CR-016, CR-017
**Arquivos:**
- `packages/cli/src/router/rate-limit.mjs` (criar)
- `packages/cli/test/router/rate-limit.test.mjs` (criar)

- [ ] **Test:** resposta com headers `anthropic-ratelimit-*` → atualiza state interno;
      `getRateLimit('qwen')` retorna `{ remaining: 57, limit: 60, reset: ... }`;
      SE remaining < threshold (5) → `shouldThrottle('qwen')` retorna true;
      provider sem headers → `shouldThrottle` retorna false (sem dados = não bloqueia);
      headers `retry-after` → respeita tempo de reset
- [ ] **Impl:** `RateLimitTracker` class; `updateFromHeaders(providerId, headers)`;
      `getRateLimit(providerId)` → state atual; `shouldThrottle(providerId, threshold)`;
      parse `anthropic-ratelimit-requests-limit/remaining`, `tokens-limit/remaining`, `reset`, `retry-after`
- [ ] **Review:** state é em memória (não persiste entre restarts — OK para Fase 1);
      parsing tolerante (headers ausentes = null, não crash);
      thread-safe (single-threaded Node, mas sem race em async gaps)

### TG-05 — Circuit breaker · EARS: CR-018, CR-019, CR-020, CR-021, CR-022, CR-023, CR-024
**Arquivos:**
- `packages/cli/src/router/circuit-breaker.mjs` (criar)
- `packages/cli/test/router/circuit-breaker.test.mjs` (criar)

- [ ] **Test:** 3 falhas consecutivas → state 'open';
      'open' → `canRequest()` retorna false;
      após resetTimeoutMs (60s) → state 'half-open';
      'half-open' + falha → volta 'open' (reset timer);
      'half-open' + sucesso → 'closed' (reset contador);
      `getState(providerId)` → { state, failures, lastFailure, openedAt }
- [ ] **Impl:** `CircuitBreaker` class; states: 'closed' | 'open' | 'half-open';
      `recordSuccess(providerId)` → reset contador, state 'closed';
      `recordFailure(providerId)` → incrementa, abre se >= threshold;
      `canRequest(providerId)` → checa state + timeout;
      timer por provider (setTimeout para open → half-open)
- [ ] **Review:** timer é limpo no shutdown (sem memory leak);
      threshold e timeout configuráveis via config.json;
      logs em cada transição de state (observabilidade)

---

## FASE 3 — Fallback + Context Window

### TG-06 — Fallback engine · EARS: CR-025, CR-026, CR-027, CR-028, CR-029
**Arquivos:**
- `packages/cli/src/router/fallback.mjs` (criar)
- `packages/cli/test/router/fallback.test.mjs` (criar)

- [ ] **Test:** provider primário falha (500) → tenta próximo na chain;
      chain: [qwen, zai, anthropic] → qwen 500 → zai 200 → usa zai;
      todos falham → retorna 503 com detalhes;
      circuit open → pula provider (não tenta);
      rate limit < threshold → pula provider;
      contador de fallbacks exposto via métricas
- [ ] **Impl:** `FallbackEngine` class; `execute(request, chain, context)` → response;
      itera chain: checa circuit breaker + rate limit → tenta provider;
      bufferiza request body (ArrayBuffer) para retry;
      se todos falham → 503 com `{ attempted: [...], errors: [...] }`;
      incrementa contador `fallbacks_triggered`
- [ ] **Review:** body bufferizado é limpo após sucesso (sem memory leak);
      timeout total de fallback (30s) para não travar cliente;
      logs de cada tentativa (provider, erro, tempo)

### TG-07 — Context window routing · EARS: CR-030, CR-031, CR-032, CR-033, CR-034
**Arquivos:**
- `packages/cli/src/router/context-window.mjs` (criar)
- `packages/cli/test/router/context-window.test.mjs` (criar)

- [ ] **Test:** request com 150k tokens → filtra providers com contextWindow < 180k (150k * 1.2);
      providers capazes ordenados por: rate limit > custo > latência;
      nenhum provider capaz → 400 com erro claro;
      estimativa de tokens conta messages (content length / 4 chars ≈ tokens)
- [ ] **Impl:** `estimateTokens(messages)` → number (heurística: chars/4);
      `filterByContextWindow(providers, tokens)` → providers capazes;
      `sortByPreference(capable, rateLimits, costs)` → ordenados;
      integração com FallbackEngine (filtra antes de tentar)
- [ ] **Review:** heurística é conservadora (margin 1.2x);
      custo lido de `config.providers[id].costPerToken`;
      latência lida de métricas (avg_latency_ms)

---

## FASE 4 — Dashboard de Métricas

### TG-08 — Metrics server · EARS: CR-035, CR-036, CR-037, CR-038, CR-039
**Arquivos:**
- `packages/cli/src/router/metrics.mjs` (criar)
- `packages/cli/src/router/metrics-server.mjs` (criar)
- `packages/cli/test/router/metrics.test.mjs` (criar)

- [ ] **Test:** request processado → incrementa contador (requests, tokens_in, tokens_out);
      GET `/metrics` → JSON com schema do CR-036;
      POST `/metrics/reset` → zera contadores;
      persistência a cada 60s em `~/.claude/router/metrics.json`;
      uptime_seconds calculado corretamente;
      cache_hit_rate = hits / total (0 se total = 0)
- [ ] **Impl:** `MetricsCollector` class; `recordRequest(providerId, tokensIn, tokensOut, latencyMs, costUsd)`;
      `recordError(providerId)`; `recordFallback()`; `recordCacheHit()`;
      `getMetrics()` → JSON; `reset()`; `persist()` → JSON file;
      `MetricsServer` → http.Server em `localhost:9192`; handlers GET/POST
- [ ] **Review:** métricas são atômicas (sem race em incrementos);
      persistência é best-effort (erro de escrita não crasha);
      JSON file é criado se não existe (mkdir recursive)

---

## FASE 5 — Integração Prismanage

### TG-09 — Config generator · EARS: CR-041, CR-042
**Arquivos:**
- `packages/cli/src/setup/run/providers.mjs` (alterar)
- `packages/cli/src/router/config-writer.mjs` (criar)
- `packages/cli/test/router/config-writer.test.mjs` (criar)

- [ ] **Test:** `setup run providers --provider qwen` gera `~/.claude/router/config.json`;
      config tem schema do CR-040 (providers, active, fallback, circuitBreaker, rateLimitThreshold);
      providers vêm de `resolveProviders(config)` (registry canônico);
      fallback chain gerada automaticamente (ordem: qwen > zai > kimi > anthropic);
      config existente é mergeada (não sobrescreve customizações do usuário);
      hot reload: mudar config.json → router detecta em < 5s (fs.watch)
- [ ] **Impl:** `generateRouterConfig(providerId, providers)` → RouterConfig;
      integração em `setup/run/providers.mjs` (após gerar active.json + settings.json);
      `watchConfig(path, callback)` → fs.watch com debounce (500ms);
      validação de schema antes de aplicar (rollback se inválido)
- [ ] **Review:** config.json é a FONTE ÚNICA (active.json vira derivado, não canônico);
      merge é raso (provider custom não é perdido);
      fs.watch funciona em Windows/Mac/Linux (testar em todos)

### TG-10 — Feature flag + backward compat · EARS: CR-044, CR-045, CR-046
**Arquivos:**
- `packages/cli/src/router/feature-flag.mjs` (criar)
- `packages/cli/src/setup/run/providers.mjs` (alterar)
- `packages/cli/test/router/feature-flag.test.mjs` (criar)

- [ ] **Test:** `CLAUDE_ROUTER_ENABLED=true` → setup gera config do router + active.json;
      `CLAUDE_ROUTER_ENABLED=false` (default) → setup gera só active.json (modo antigo);
      `settings.json` env aponta para `localhost:9191` SE flag=true;
      SE flag=false → env vars diretas (ANTHROPIC_BASE_URL, ANTHROPIC_DEFAULT_*_MODEL);
      router não rodando + flag=true → log de aviso + fallback para modo antigo
- [ ] **Impl:** `isRouterEnabled()` → lê env `CLAUDE_ROUTER_ENABLED` (default false);
      `setup run providers` condiciona geração de config.json na flag;
      `settings.json` env é gerado diferente conforme flag;
      health check do router (GET /health) antes de apontar ANTHROPIC_BASE_URL para localhost
- [ ] **Review:** default=false é seguro (não quebra nada existente);
      migração é opt-in (usuário decide quando ativar);
      docs claros no runbook.md

---

## FASE 6 — Migração dos Sistemas Antigos

### TG-11 — Scripts shell → router · EARS: CR-046, CR-047
**Arquivos:**
- `packages/cli/src/setup/run/claude.mjs` (alterar)
- `packages/cli/templates/claude/bin/claude-router.mjs` (criar — template)
- `packages/cli/test/setup/run/claude-router.test.mjs` (criar)

- [ ] **Test:** `setup run claude` gera `~/.claude/bin/claude-router` (wrapper shell);
      `claude-router` faz `curl localhost:9191/health` → se ok, usa router;
      se router não rodando → fallback para `claude-pick` (modo antigo);
      `claude-pick` e `claude-use` continuam funcionando (backward compat);
      documentação de migração gerada em `~/.claude/router/MIGRATION.md`
- [ ] **Impl:** template `claude-router` (shell script) → copia para `~/.claude/bin/`;
      `claude-router` é wrapper: checa health do router → `exec claude` com `ANTHROPIC_BASE_URL=localhost:9191`;
      fallback: se router não responde → source `.sh` antigo + `exec claude`;
      `MIGRATION.md` com passo-a-passo (ativar router, testar, desativar antigo)
- [ ] **Review:** zero quebra (antigo continua funcionando);
      wrapper é leve (sem dependências, só curl + bash);
      docs são claros e testados (alguém consegue seguir sem ajuda)

### TG-12 — VS Code profiles → router · EARS: CR-046
**Arquivos:**
- `packages/cli/src/lib/vscode-profiles.mjs` (alterar)
- `packages/cli/test/vscode-profiles.test.mjs` (alterar)

- [ ] **Test:** `profileCommand('qwen')` gera comando que usa router (não `claude-qwen`);
      comando: `source ~/.claude/bin/claude-router && claude --continue || claude`;
      todos providers apontam para o MESMO router (diferenciação via config, não função);
      keybindings continuam funcionando (ctrl+shift+1/2/3);
      fallback: se router não rodando → `claude-pick` interativo
- [ ] **Impl:** `profileCommand(id)` → usa `claude-router` wrapper (TG-11);
      remove referências a `claude-claude`, `claude-kimi`, `claude-qwen` (inexistentes);
      todos perfis usam o mesmo comando base (router decide provider);
      `providerFunctionName(id)` deprecado (mantido para backward compat, mas log de aviso)
- [ ] **Review:** perfis gerados são idênticos para todos providers (router decide);
      keybindings não mudam (ctrl+shift+1/2/3 continuam);
      teste de regressão: perfis antigos são sobrescritos com --overwrite

---

## FASE 7 — Limpeza e Documentação

### TG-13 — Remover arquivos antigos · EARS: (nenhum — cleanup)
**Arquivos:**
- `~/.claude/providers/*.sh` (marcar como deprecated, não deletar ainda)
- `packages/cli/src/lib/vscode-profiles.mjs` (remover funções deprecated)
- `packages/cli/docs/providers.md` (atualizar)

- [ ] **Test:** `providerFunctionName('qwen')` retorna deprecration warning;
      `~/.claude/providers/qwen.sh` tem header `# DEPRECATED: use router` (se usuário migrar);
      docs atualizados (providers.md aponta para router)
- [ ] **Impl:** deprecation warnings em funções antigas (console.error);
      header `# DEPRECATED` nos `.sh` antigos;
      `providers.md` atualizado (seção "Migração para Router");
      changelog entry (CHANGELOG.md)
- [ ] **Review:** zero quebra (antigo funciona com warning);
      docs são claros (usuário sabe como migrar);
      timeline de remoção documentada (ex.: "remover em 6 meses")

### TG-14 — Documentação final · EARS: CR-047
**Arquivos:**
- `packages/cli/docs/router.md` (criar)
- `packages/cli/docs/router-architecture.md` (criar)
- `README.md` (atualizar)

- [ ] **Test:** docs cobrem: instalação, configuração, uso, migração, troubleshooting;
      exemplos de config.json para cada provider;
      diagrama de arquitetura (ASCII art ou Mermaid);
      FAQ (erros comuns, como debugar, como adicionar provider custom)
- [ ] **Impl:** `router.md` — guia do usuário (como usar);
      `router-architecture.md` — guide do desenvolvedor (como funciona);
      README.md — seção "Claude Router" com link para docs;
      exemplos de config.json (anthropic, qwen, zai, kimi)
- [ ] **Review:** docs são testados (alguém consegue seguir do zero);
      exemplos são validados (config.json funciona de verdade);
      diagrama é claro (mostra fluxo completo)

---

## Wave final — dois checkers
- [ ] **Anti-pattern checker** (`packages/cli/src/router/**`):
      - Zero `if (provider === 'qwen')` (adapter pattern)
      - Zero segredos em logs/métricas
      - Zero dependência circular entre módulos do router
      - Funções puras onde possível (resolver, config, metrics)
      - I/O controlado (config.mjs, metrics.mjs, proxy.mjs)
- [ ] **Bugs checker** (`packages/cli/src/router/**` + arquivos tocados):
      - Race conditions em circuit breaker (async gaps)
      - Memory leaks em streams (buffer não liberado)
      - Error handling (todas exceções capturadas, logs estruturados)
      - Timeout handling (requests não ficam pendurados)
      - Config validation (schema inválido não crasha router)

---

## Definition of Done (feature)
- [ ] Todo requisito `CR-001..057` do ears.md coberto por teste
- [ ] `tsc -b` limpo · suíte de testes verde · sem regressão
- [ ] Teste de **integração** do fluxo principal ponta-a-ponta (Claude Code → router → provider)
- [ ] Teste de **carga** (100 requests concorrentes, latência < 10ms)
- [ ] `status.md` atualizado e `decisions.md` registra as decisões tomadas
- [ ] `runbook.md` atualizado (deploy, rollback, monitoramento)
- [ ] Migration guide testado (alguém seguiu do zero sem ajuda)
- [ ] Coverage > 80% (Istanbul/c8)
- [ ] Zero `claude-claude`, `claude-kimi`, `claude-qwen` referenciado (removido)

---

## Rastreabilidade TG → EARS → arquivos

| TG | EARS | Arquivos | Pronto p/ buildar |
|----|------|----------|-------------------|
| TG-00 | CR-040, CR-043 | `router/types.d.ts`, `router/config.mjs` | ✅ agora |
| TG-01 | CR-001..005, CR-007 | `router/proxy.mjs`, `router/server.mjs` | ✅ agora (depende TG-00) |
| TG-02 | CR-006 | `router/stream.mjs` | ⚠️ depende TG-01 |
| TG-03 | CR-008..012 | `router/resolver.mjs` | ✅ agora (depende TG-00) |
| TG-04 | CR-013..017 | `router/rate-limit.mjs` | ⚠️ depende TG-01 |
| TG-05 | CR-018..024 | `router/circuit-breaker.mjs` | ⚠️ depende TG-04 |
| TG-06 | CR-025..029 | `router/fallback.mjs` | ⚠️ depende TG-04, TG-05 |
| TG-07 | CR-030..034 | `router/context-window.mjs` | ⚠️ depende TG-06 |
| TG-08 | CR-035..039 | `router/metrics.mjs`, `router/metrics-server.mjs` | ⚠️ depende TG-01 |
| TG-09 | CR-041, CR-042 | `setup/run/providers.mjs`, `router/config-writer.mjs` | ⚠️ depende TG-00 |
| TG-10 | CR-044..046 | `router/feature-flag.mjs` | ⚠️ depende TG-09 |
| TG-11 | CR-046, CR-047 | `setup/run/claude.mjs`, `templates/claude/bin/claude-router` | ⚠️ depende TG-10 |
| TG-12 | CR-046 | `lib/vscode-profiles.mjs` | ⚠️ depende TG-11 |
| TG-13 | — | cleanup + deprecation | ⚠️ depende TG-12 |
| TG-14 | CR-047 | docs | ⚠️ depende TG-13 |
