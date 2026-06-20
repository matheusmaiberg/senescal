#!/usr/bin/env node
/**
 * scripts/pagarme-setup-webhook.mjs
 *
 * Cria ou atualiza o webhook da Pagar.me (API v5) apontando para o endpoint
 * `/webhook/payment/pagarme` da aplicação.
 *
 * Uso:
 *   node scripts/pagarme-setup-webhook.mjs --env=sandbox --url=https://preview.fimdatrilha-com-br.pages.dev/webhook/payment/pagarme
 *   node scripts/pagarme-setup-webhook.mjs --env=production --url=https://www.fimdatrilha.com.br/webhook/payment/pagarme
 *   node scripts/pagarme-setup-webhook.mjs --url=https://... --events=order.paid,charge.refunded --dry-run
 *
 * Env (em ordem de precedência: CLI > process.env > scripts/.env):
 *   PAGARME_API_KEY            — secret key (sk_test_... / sk_live_...)
 *   PAGARME_WEBHOOK_URL        — URL pública do endpoint de webhook
 *   PAGARME_WEBHOOK_USER       — usuário do Basic Auth (default: fimdatrilha-webhook)
 *   PAGARME_WEBHOOK_PASSWORD   — senha do Basic Auth (só exibida no log, não enviada à Pagar.me)
 */

import { readFileSync, existsSync } from 'node:fs'
import { resolve, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

const __filename = fileURLToPath(import.meta.url)
const __dirname = dirname(__filename)

const DEFAULT_EVENTS = [
  'order.paid',
  'order.payment_failed',
  'order.canceled',
  'charge.refunded',
]

const DEFAULT_USER = 'fimdatrilha-webhook'

const ENV_BASE_URL = {
  sandbox: 'https://sdx-api.pagar.me/core/v5',
  production: 'https://api.pagar.me/core/v5',
}

// ─── helpers ─────────────────────────────────────────────────────────────────

function log(message, color = 'reset') {
  const colors = {
    reset: '\x1b[0m',
    blue: '\x1b[34m',
    green: '\x1b[32m',
    yellow: '\x1b[33m',
    red: '\x1b[31m',
  }
  console.log(`${colors[color] ?? colors.reset}${message}${colors.reset}`)
}

function parseArgs(argv) {
  const positional = []
  const flags = {}
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]
    if (arg.startsWith('--')) {
      const eq = arg.indexOf('=')
      if (eq !== -1) {
        flags[arg.slice(2, eq)] = arg.slice(eq + 1)
      } else if (i + 1 < argv.length && !argv[i + 1].startsWith('-')) {
        flags[arg.slice(2)] = argv[++i]
      } else {
        flags[arg.slice(2)] = true
      }
    } else {
      positional.push(arg)
    }
  }
  return { positional, flags }
}

function loadDotenv() {
  const envPath = resolve(__dirname, '.env')
  if (!existsSync(envPath)) return
  const raw = readFileSync(envPath, 'utf-8')
  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim()
    if (!trimmed || trimmed.startsWith('#')) continue
    const idx = trimmed.indexOf('=')
    if (idx === -1) continue
    const key = trimmed.slice(0, idx).trim()
    let value = trimmed.slice(idx + 1).trim()
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1)
    }
    if (!(key in process.env)) process.env[key] = value
  }
}

function basicAuth(key) {
  return 'Basic ' + Buffer.from(`${key}:`).toString('base64')
}

function detectEnvFromKey(key) {
  if (key.startsWith('sk_live_')) return 'production'
  if (key.startsWith('sk_test_')) return 'sandbox'
  return 'sandbox'
}

async function pagarmeRequest(baseUrl, apiKey, endpoint, { method = 'GET', body } = {}) {
  const url = `${baseUrl.replace(/\/$/, '')}${endpoint}`
  const res = await fetch(url, {
    method,
    headers: {
      Authorization: basicAuth(apiKey),
      'Content-Type': 'application/json',
      'User-Agent': 'fimdatrilha-setup-webhook/1.0',
    },
    body: body ? JSON.stringify(body) : undefined,
  })

  const text = await res.text()
  let data
  try {
    data = text ? JSON.parse(text) : null
  } catch {
    data = { raw: text }
  }

  if (!res.ok) {
    const msg = data?.message || data?.raw || text || `HTTP ${res.status}`
    throw new Error(`${method} ${endpoint} falhou: ${res.status} — ${msg}`)
  }

  return data
}

async function listWebhooks(baseUrl, apiKey) {
  const data = await pagarmeRequest(baseUrl, apiKey, '/webhooks')
  return Array.isArray(data) ? data : data?.data || []
}

async function createWebhook(baseUrl, apiKey, payload) {
  return pagarmeRequest(baseUrl, apiKey, '/webhooks', { method: 'POST', body: payload })
}

async function updateWebhook(baseUrl, apiKey, id, payload) {
  return pagarmeRequest(baseUrl, apiKey, `/webhooks/${id}`, { method: 'PUT', body: payload })
}

// ─── main ────────────────────────────────────────────────────────────────────

async function main() {
  loadDotenv()

  const { flags } = parseArgs(process.argv.slice(2))
  const dryRun = flags['dry-run'] === true || flags.dryRun === true

  const apiKey = flags['pagarme-api-key'] || process.env.PAGARME_API_KEY || ''
  if (!apiKey) {
    log('❌ PAGARME_API_KEY é obrigatória (env ou --pagarme-api-key)', 'red')
    process.exit(1)
  }

  const env = flags.env || detectEnvFromKey(apiKey)
  const baseUrl = ENV_BASE_URL[env] || ENV_BASE_URL.sandbox

  const webhookUrl = flags.url || process.env.PAGARME_WEBHOOK_URL || ''
  if (!webhookUrl) {
    log('❌ URL do webhook é obrigatória (env PAGARME_WEBHOOK_URL ou --url)', 'red')
    log('   Exemplo: --url=https://www.fimdatrilha.com.br/webhook/payment/pagarme', 'yellow')
    process.exit(1)
  }

  if (!webhookUrl.startsWith('https://')) {
    log('❌ A URL do webhook deve usar HTTPS', 'red')
    process.exit(1)
  }

  const events = flags.events
    ? String(flags.events).split(',').map((e) => e.trim()).filter(Boolean)
    : DEFAULT_EVENTS

  const basicAuthUser = flags['basic-auth-user'] || process.env.PAGARME_WEBHOOK_USER || DEFAULT_USER
  const basicAuthPassword = flags['basic-auth-password'] || process.env.PAGARME_WEBHOOK_PASSWORD || ''

  const payload = {
    url: webhookUrl,
    events,
    headers: {
      'X-Webhook-Source': 'fimdatrilha-setup-webhook',
    },
  }

  log(`\n🔧 Pagar.me Webhook Setup (${env})`, 'blue')
  log(`   Base URL: ${baseUrl}`, 'blue')
  log(`   Webhook URL: ${webhookUrl}`, 'blue')
  log(`   Eventos: ${events.join(', ')}`, 'blue')
  log(`   Basic Auth user: ${basicAuthUser}`, 'blue')
  if (!basicAuthPassword) {
    log('   ⚠️  PAGARME_WEBHOOK_PASSWORD não definido — habilite a autenticação no dashboard da Pagar.me manualmente.', 'yellow')
  }

  if (dryRun) {
    log('\n🏃 [dry-run] Nenhuma chamada à API foi feita.', 'yellow')
    log('   Payload que seria enviado:', 'yellow')
    console.log(JSON.stringify(payload, null, 2))
    process.exit(0)
  }

  log('\n📡 Buscando webhooks existentes...', 'blue')
  const existing = await listWebhooks(baseUrl, apiKey)
  const matched = existing.find((w) => w.url === webhookUrl)

  let result
  if (matched) {
    log(`📝 Webhook existente encontrado (${matched.id}); atualizando eventos/headers...`, 'yellow')
    result = await updateWebhook(baseUrl, apiKey, matched.id, payload)
  } else {
    log('➕ Criando novo webhook...', 'blue')
    result = await createWebhook(baseUrl, apiKey, payload)
  }

  log(`\n✅ Webhook configurado com sucesso`, 'green')
  log(`   ID: ${result.id}`, 'green')
  log(`   URL: ${result.url}`, 'green')
  log(`   Status: ${result.status || 'active'}`, 'green')
  log(`   Eventos: ${Array.isArray(result.events) ? result.events.join(', ') : events.join(', ')}`, 'green')

  if (basicAuthPassword) {
    log('\n🔒 Lembrete de segurança:', 'yellow')
    log(`   No dashboard Pagar.me, habilite autenticação HTTP Basic para este webhook:`, 'yellow')
    log(`   Usuário: ${basicAuthUser}`, 'yellow')
    log(`   Senha:   <valor de PAGARME_WEBHOOK_PASSWORD>`, 'yellow')
  }

  log('\n🧪 Próximo passo: faça um pagamento de teste e confira se o endpoint responde 200.', 'blue')
}

main().catch((err) => {
  log(`\n❌ Erro: ${err.message}`, 'red')
  process.exit(1)
})
