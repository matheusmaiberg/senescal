---
feature: "claude-router"
type: runbook
title: "Claude Router — Proxy inteligente multi-provider com rate limiting, fallback e observabilidade — Runbook"
updated: "2026-08-05"
created: "2026-08-05"
aliases: ["claude-router-runbook"]
cssclasses: [spec, spec-runbook, ops]
tags: [spec, runbook, ops]
---

# Claude Router — Runbook (deploy & operação)

## Variáveis de ambiente

| Variável | Secret? | Onde | Descrição |
|---|---|---|---|
| `CLAUDE_ROUTER_ENABLED` | não | shell / `.env` | Feature flag. `true` ativa router, `false` (default) usa modo antigo |
| `CLAUDE_ROUTER_PORT` | não | shell / `.env` | Porta do router (default: `9191`) |
| `CLAUDE_ROUTER_METRICS_PORT` | não | shell / `.env` | Porta do dashboard de métricas (default: `9192`) |
| `CLAUDE_ROUTER_CONFIG_PATH` | não | shell / `.env` | Path do config.json (default: `~/.claude/router/config.json`) |
| `CLAUDE_ROUTER_LOG_LEVEL` | não | shell / `.env` | Nível de log: `debug`, `info`, `warn`, `error` (default: `info`) |
| `QWEN_API_KEY` | sim | `~/.prismanage/.env` | API key do Qwen (lida pelo router, nunca logada) |
| `ZAI_API_KEY` | sim | `~/.prismanage/.env` | API key do Z.AI (lida pelo router, nunca logada) |
| `KIMI_API_KEY` | sim | `~/.prismanage/.env` | API key do Kimi (lida pelo router, nunca logada) |
| `ANTHROPIC_API_KEY` | sim | `~/.prismanage/.env` | API key do Anthropic (lida pelo router, nunca logada) |

**Nota:** API keys são lidas do `~/.prismanage/.env` (env global) ou `.env` do projeto. NUNCA são logadas ou expostas em métricas.

## Configuração

### Arquivo de config

**Path:** `~/.claude/router/config.json`

**Schema:**
```json
{
  "providers": [
    {
      "id": "qwen",
      "baseUrl": "https://token-plan.ap-southeast-1.maas.aliyuncs.com/apps/anthropic",
      "apiKeyEnv": "QWEN_API_KEY",
      "contextWindow": 200000,
      "models": {
        "opus": "qwen3.8-max-preview",
        "sonnet": "qwen3.7-plus",
        "haiku": "qwen3.6-flash",
        "default": "qwen3.7-plus"
      },
      "limits": {
        "rpm": 60,
        "tpm": 100000
      },
      "costPerToken": {
        "input": 0.000001,
        "output": 0.000002
      }
    },
    {
      "id": "zai",
      "baseUrl": "https://api.z.ai/api/anthropic",
      "apiKeyEnv": "ZAI_API_KEY",
      "contextWindow": 200000,
      "models": {
        "opus": "glm-5.2",
        "sonnet": "glm-4.7",
        "haiku": "glm-4.5-flash",
        "default": "glm-5.2"
      },
      "limits": {
        "rpm": 30,
        "tpm": 50000
      },
      "costPerToken": {
        "input": 0.0000015,
        "output": 0.000003
      }
    }
  ],
  "active": "qwen",
  "fallback": {
    "opus": ["qwen", "zai", "anthropic"],
    "sonnet": ["qwen", "zai", "kimi"],
    "haiku": ["qwen", "zai"]
  },
  "circuitBreaker": {
    "failureThreshold": 3,
    "resetTimeoutMs": 60000
  },
  "rateLimitThreshold": 5
}
```

### Gerar config automaticamente

```bash
# Gera config.json a partir do registry canônico (providers.mjs)
prismanage setup run providers --provider qwen

# Dry-run (preview sem escrever)
prismanage setup run providers --provider qwen --dry-run

# Overwrite (sobrescreve config existente)
prismanage setup run providers --provider qwen --overwrite
```

### Editar config manualmente

```bash
# Abre config no editor
$EDITOR ~/.claude/router/config.json

# Router detecta mudança automaticamente (hot reload via fs.watch)
# Não precisa restart
```

## Deploy

### Fase 1-5 (router opcional, feature flag=false)

Router não é iniciado automaticamente. Usuário deve iniciar manualmente se quiser testar:

```bash
# Iniciar router (foreground)
node packages/cli/src/router/server.mjs

# Iniciar router (background)
node packages/cli/src/router/server.mjs &

# Verificar se router está rodando
curl http://localhost:9191/health
# Responde: {"status":"ok","version":"1.0.0","uptime":123}
```

### Fase 6 (router recomendado, feature flag=true)

Router é iniciado automaticamente pelo wrapper `claude-router`:

```bash
# Wrapper checa se router está rodando, inicia se não
~/.claude/bin/claude-router

# Ou usa Claude Code diretamente (wrapper é transparente)
claude
```

### Auto-start no boot (opcional, usuários avançados)

#### Linux (systemd)

```bash
# Cria service file
sudo tee /etc/systemd/system/claude-router.service > /dev/null <<EOF
[Unit]
Description=Claude Router
After=network.target

[Service]
Type=simple
User=$USER
ExecStart=/usr/bin/node /path/to/packages/cli/src/router/server.mjs
Restart=always
RestartSec=10
Environment=CLAUDE_ROUTER_PORT=9191
Environment=CLAUDE_ROUTER_METRICS_PORT=9192

[Install]
WantedBy=multi-user.target
EOF

# Habilita e inicia
sudo systemctl daemon-reload
sudo systemctl enable claude-router
sudo systemctl start claude-router

# Verifica status
sudo systemctl status claude-router

# Ver logs
sudo journalctl -u claude-router -f
```

#### macOS (launchd)

```bash
# Cria plist file
tee ~/Library/LaunchAgents/com.claude.router.plist > /dev/null <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
    <key>Label</key>
    <string>com.claude.router</string>
    <key>ProgramArguments</key>
    <array>
        <string>/usr/local/bin/node</string>
        <string>/path/to/packages/cli/src/router/server.mjs</string>
    </array>
    <key>RunAtLoad</key>
    <true/>
    <key>KeepAlive</key>
    <true/>
    <key>StandardOutPath</key>
    <string>/tmp/claude-router.log</string>
    <key>StandardErrorPath</key>
    <string>/tmp/claude-router.error.log</string>
    <key>EnvironmentVariables</key>
    <dict>
        <key>CLAUDE_ROUTER_PORT</key>
        <string>9191</string>
        <key>CLAUDE_ROUTER_METRICS_PORT</key>
        <string>9192</string>
    </dict>
</dict>
</plist>
EOF

# Carrega e inicia
launchctl load ~/Library/LaunchAgents/com.claude.router.plist

# Verifica status
launchctl list | grep claude.router

# Ver logs
tail -f /tmp/claude-router.log
```

#### Windows (Task Scheduler)

```powershell
# Cria task (PowerShell admin)
$action = New-ScheduledTaskAction -Execute "node.exe" -Argument "C:\path\to\packages\cli\src\router\server.mjs"
$trigger = New-ScheduledTaskTrigger -AtStartup
$settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries
Register-ScheduledTask -TaskName "ClaudeRouter" -Action $action -Trigger $trigger -Settings $settings -User $env:USERNAME

# Inicia manualmente
Start-ScheduledTask -TaskName "ClaudeRouter"

# Verifica status
Get-ScheduledTask -TaskName "ClaudeRouter"
```

## Rollback

### Desativar router (voltar para modo antigo)

```bash
# 1. Desativa feature flag
export CLAUDE_ROUTER_ENABLED=false

# 2. Para router (se estiver rodando)
pkill -f "node.*router/server.mjs"
# Ou no Windows: taskkill /F /IM node.exe /FI "WINDOWTITLE eq ClaudeRouter"

# 3. Restaura settings.json antigo (sem ANTHROPIC_BASE_URL=localhost:9191)
prismanage setup run providers --provider qwen --overwrite

# 4. Verifica se voltou para modo antigo
prismanage agent check providers
# Deve mostrar provider direto (não localhost:9191)
```

### Rollback de emergência (router crashando)

```bash
# 1. Para router
pkill -f "node.*router/server.mjs"

# 2. Desativa feature flag
export CLAUDE_ROUTER_ENABLED=false

# 3. Claude Code volta para modo antigo automaticamente
# (wrapper claude-router detecta que router não está rodando e fallback)
```

## Monitoramento / alertas

### Dashboard de métricas

```bash
# Lê métricas (JSON)
curl http://localhost:9192/metrics | jq

# Exemplo de output:
{
  "providers": {
    "qwen": {
      "requests": 150,
      "tokens_in": 45000,
      "tokens_out": 12000,
      "avg_latency_ms": 1200,
      "errors": 3,
      "rate_limit_remaining": 57,
      "cost_usd": 0.45
    },
    "zai": {
      "requests": 23,
      "tokens_in": 8000,
      "tokens_out": 2500,
      "avg_latency_ms": 1800,
      "errors": 0,
      "rate_limit_remaining": 28,
      "cost_usd": 0.12
    }
  },
  "fallbacks_triggered": 5,
  "circuit_breaker_open": [],
  "cache_hit_rate": 0.23,
  "uptime_seconds": 86400
}
```

### Health check

```bash
# Verifica se router está vivo
curl http://localhost:9191/health

# Responde:
{
  "status": "ok",
  "version": "1.0.0",
  "uptime": 86400,
  "providers": ["qwen", "zai", "kimi", "anthropic"],
  "active": "qwen"
}
```

### Logs

```bash
# Logs em tempo real (se rodando com systemd)
sudo journalctl -u claude-router -f

# Logs em arquivo (se rodando com launchd)
tail -f /tmp/claude-router.log

# Logs em stdout (se rodando manual)
node packages/cli/src/router/server.mjs 2>&1 | tee /tmp/claude-router.log
```

### Alertas (o que observar)

| Sintoma | Causa provável | Ação |
|---|---|---|
| `circuit_breaker_open` não vazio | Provider indisponível | Verificar status do provider, aguardar reset (60s) |
| `fallbacks_triggered` alto | Providers instáveis | Verificar logs, checar rate limits |
| `errors` alto | Erros de provider ou rede | Verificar logs, checar API keys |
| `rate_limit_remaining` baixo | Rate limit próximo | Aguardar reset ou trocar provider |
| `avg_latency_ms` alto | Provider lento ou rede | Verificar logs, considerar trocar provider |
| Router não responde | Crash ou não iniciado | Verificar logs, reiniciar router |

### Reset de métricas

```bash
# Reseta todos contadores
curl -X POST http://localhost:9192/metrics/reset

# Reseta métricas de um provider específico
curl -X POST http://localhost:9192/metrics/reset?provider=qwen
```

## Como reativar / desligar

### Ativar router (opt-in)

```bash
# 1. Gera config.json
prismanage setup run providers --provider qwen

# 2. Ativa feature flag
export CLAUDE_ROUTER_ENABLED=true

# 3. Inicia router
node packages/cli/src/router/server.mjs &

# 4. Verifica se está rodando
curl http://localhost:9191/health

# 5. Testa com Claude Code
claude
```

### Desligar router (voltar para modo antigo)

```bash
# 1. Desativa feature flag
export CLAUDE_ROUTER_ENABLED=false

# 2. Para router
pkill -f "node.*router/server.mjs"

# 3. Claude Code volta para modo antigo automaticamente
```

## Troubleshooting

### "Model not exist."

**Sintoma:** Claude Code retorna erro "Model not exist."

**Causas possíveis:**
1. Router não está rodando
2. Config.json inválido ou desatualizado
3. Provider não reconhece model ID
4. API key inválida

**Diagnóstico:**
```bash
# 1. Verifica se router está rodando
curl http://localhost:9191/health

# 2. Verifica config.json
cat ~/.claude/router/config.json | jq

# 3. Verifica provider (comando prismanage)
prismanage agent check providers --ping

# 4. Verifica logs do router
tail -f /tmp/claude-router.log
```

**Solução:**
```bash
# Se router não está rodando:
node packages/cli/src/router/server.mjs &

# Se config.json inválido:
prismanage setup run providers --provider qwen --overwrite

# Se provider não reconhece model ID:
# Edita config.json e ajusta models.{alias}

# Se API key inválida:
# Verifica ~/.prismanage/.env ou .env do projeto
```

### "Connection refused"

**Sintoma:** Claude Code não consegue conectar no router

**Causas possíveis:**
1. Router não está rodando
2. Porta errada
3. Firewall bloqueando

**Diagnóstico:**
```bash
# 1. Verifica se router está rodando
ps aux | grep "router/server.mjs"

# 2. Verifica porta
lsof -i :9191  # Linux/Mac
netstat -ano | findstr :9191  # Windows

# 3. Verifica firewall
sudo ufw status  # Linux
```

**Solução:**
```bash
# Se router não está rodando:
node packages/cli/src/router/server.mjs &

# Se porta errada:
export CLAUDE_ROUTER_PORT=9191

# Se firewall bloqueando:
sudo ufw allow 9191  # Linux
```

### Rate limit excedido

**Sintoma:** Router retorna 429 Too Many Requests

**Causa:** Provider atingiu limite de requests/tokens

**Diagnóstico:**
```bash
# Verifica rate limits
curl http://localhost:9192/metrics | jq '.providers | to_entries[] | {key: .key, remaining: .value.rate_limit_remaining}'
```

**Solução:**
```bash
# 1. Aguarda reset (lê anthropic-ratelimit-reset)
# 2. Ou troca para outro provider (fallback chain)
# 3. Ou ajusta config.json (aumenta rateLimitThreshold)
```

### Circuit breaker aberto

**Sintoma:** Router não tenta provider (circuit breaker open)

**Causa:** Provider falhou 3x consecutivas

**Diagnóstico:**
```bash
# Verifica circuit breaker state
curl http://localhost:9192/metrics | jq '.circuit_breaker_open'
```

**Solução:**
```bash
# 1. Aguarda 60s (reset automático para half-open)
# 2. Ou reseta circuit breaker manualmente
curl -X POST http://localhost:9192/circuit-breaker/reset?provider=qwen

# 3. Ou ajusta config.json (aumenta failureThreshold)
```

### Streaming não funciona

**Sintoma:** Claude Code não recebe chunks SSE

**Causas possíveis:**
1. Router não suporta streaming (bug)
2. Provider não suporta streaming
3. Bufferizando (não faz passthrough)

**Diagnóstico:**
```bash
# Verifica logs do router
tail -f /tmp/claude-router.log | grep stream

# Testa streaming manual
curl -N http://localhost:9191/v1/messages \
  -H "Content-Type: application/json" \
  -d '{"model":"opus","messages":[{"role":"user","content":"Hello"}],"stream":true}'
```

**Solução:**
```bash
# Se router não suporta streaming:
# Atualiza router (TG-02)

# Se provider não suporta streaming:
# Usa outro provider ou desativa streaming

# Se bufferizando:
# Verifica código do router (proxy.mjs, stream.mjs)
```

## Migration Guide

### De scripts shell (Sistema A) para router

**Antes:**
```bash
# ~/.claude/bin/claude-pick
source ~/.claude/providers/qwen.sh
provider_activate
exec claude
```

**Depois:**
```bash
# ~/.claude/bin/claude-router
curl -s http://localhost:9191/health > /dev/null || node packages/cli/src/router/server.mjs &
export ANTHROPIC_BASE_URL=http://localhost:9191
exec claude
```

**Passos:**
1. Gera config.json: `prismanage setup run providers --provider qwen`
2. Ativa feature flag: `export CLAUDE_ROUTER_ENABLED=true`
3. Usa wrapper `claude-router` em vez de `claude-pick`
4. (Opcional) Depreca scripts `.sh` antigos

### De VS Code profiles (Sistema B) para router

**Antes:**
```json
// VS Code settings.json
{
  "terminal.integrated.profiles.windows": {
    "(Qwen)": {
      "path": "bash.exe",
      "args": ["--login", "-i", "-c", "claude-qwen --continue || claude-qwen; exec bash -i"]
    }
  }
}
```

**Depois:**
```json
// VS Code settings.json
{
  "terminal.integrated.profiles.windows": {
    "(Qwen)": {
      "path": "bash.exe",
      "args": ["--login", "-i", "-c", "source ~/.claude/bin/claude-router && claude --continue || claude; exec bash -i"]
    }
  }
}
```

**Passos:**
1. Gera novos profiles: `prismanage setup run claude --overwrite`
2. Restart VS Code
3. Testa atalhos (ctrl+shift+1/2/3)

### De prismanage antigo (Sistema C) para router

**Antes:**
```bash
# setup run providers escrevia active.json + settings.json env
prismanage setup run providers --provider qwen
# settings.json env: ANTHROPIC_BASE_URL=https://..., ANTHROPIC_DEFAULT_*_MODEL=...
```

**Depois:**
```bash
# setup run providers escreve config.json + settings.json env
prismanage setup run providers --provider qwen
# settings.json env: ANTHROPIC_BASE_URL=http://localhost:9191
# config.json: providers, models, fallback, etc.
```

**Passos:**
1. Ativa feature flag: `export CLAUDE_ROUTER_ENABLED=true`
2. Roda setup: `prismanage setup run providers --provider qwen --overwrite`
3. Inicia router: `node packages/cli/src/router/server.mjs &`
4. Testa: `claude`

## Checklist de migração

- [ ] Ler spec completa (prd, ears, tasks, tests, decisions, context, runbook)
- [ ] Discutir decisões D-01..D-04 (porta, framework, persistência, auto-start)
- [ ] Aprovar spec
- [ ] Criar issues GitHub (1 umbrella + 14 sub-issues)
- [ ] Implementar TG-00..TG-14 (em ordem)
- [ ] Testar router localmente (feature flag=false, depois true)
- [ ] Migrar scripts shell (Sistema A)
- [ ] Migrar VS Code profiles (Sistema B)
- [ ] Migrar prismanage setup (Sistema C)
- [ ] Documentar migração (MIGRATION.md)
- [ ] Testar migração em 1 repo piloto
- [ ] Migrar todos repos
- [ ] Deprecar arquivos antigos (.sh, funções claude-*)
- [ ] Remover arquivos antigos (após 3 meses)
