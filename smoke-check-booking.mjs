#!/usr/bin/env node
/**
 * scripts/smoke-check-booking.mjs
 *
 * Verifica no PocketBase o resultado de um smoke test de pagamento com cartão.
 * Busca o booking pelo chargeId (gateway_response.order.id) ou pelo e-mail do hóspede.
 *
 * Uso:
 *   node scripts/smoke-check-booking.mjs --charge=or_abc123
 *   node scripts/smoke-check-booking.mjs --email=smoke@example.com
 *   node scripts/smoke-check-booking.mjs --charge=or_abc123 --env=app/.dev.vars
 */

import { readFileSync, existsSync } from 'node:fs'
import { resolve, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

const __filename = fileURLToPath(import.meta.url)
const __dirname = dirname(__filename)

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

function showHelp() {
  console.log(`Uso: node scripts/smoke-check-booking.mjs [flags]

Flags:
  --charge <id>     ID da cobrança Pagar.me (or_...)
  --email <email>   E-mail do hóspede usado no teste
  --env <path>      Arquivo .env/.dev.vars com PB_URL e credenciais
  --help            Exibe esta ajuda

Obs: --charge ou --email é obrigatório. Se ambos forem informados, --charge tem precedência.`)
}

function parseArgs(argv) {
  const flags = {}
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]
    if (arg === '--help' || arg === '-h') {
      flags.help = true
    } else if (arg.startsWith('--')) {
      const eq = arg.indexOf('=')
      if (eq !== -1) {
        flags[arg.slice(2, eq)] = arg.slice(eq + 1)
      } else if (i + 1 < argv.length && !argv[i + 1].startsWith('-')) {
        flags[arg.slice(2)] = argv[++i]
      } else {
        flags[arg.slice(2)] = true
      }
    }
  }
  return flags
}

function loadDotenv(envPath) {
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

async function resolveToken(pbUrl, email, password) {
  const res = await fetch(`${pbUrl}/api/collections/_superusers/auth-with-password`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ identity: email, password }),
  })
  if (!res.ok) throw new Error(`login failed: ${res.status}`)
  const data = await res.json()
  return data.token
}

async function listBookings(pbUrl, token, filter) {
  const url = new URL(`${pbUrl}/api/collections/bookings/records`)
  url.searchParams.set('filter', filter)
  url.searchParams.set('sort', '-created')
  url.searchParams.set('perPage', '5')
  const res = await fetch(url.toString(), {
    headers: { Authorization: `Bearer ${token}` },
  })
  if (!res.ok) throw new Error(`list bookings failed: ${res.status}`)
  const data = await res.json()
  return data.items ?? []
}

async function main() {
  const flags = parseArgs(process.argv.slice(2))

  if (flags.help) {
    showHelp()
    process.exit(0)
  }

  const envPath = flags.env ? resolve(flags.env) : resolve(__dirname, '../app/.dev.vars')
  loadDotenv(envPath)
  loadDotenv(resolve(__dirname, '../app/.env.local'))

  const pbUrl = String(process.env.PB_URL || '').trim().replace(/\/$/, '')
  const token = process.env.PB_SERVICE_BFF_TOKEN
  const email = process.env.PB_SERVICE_EMAIL
  const password = process.env.PB_SERVICE_PASSWORD

  if (!pbUrl) {
    log('❌ PB_URL não configurado (use --env ou defina no ambiente)', 'red')
    process.exit(1)
  }

  let authToken = token
  if (!authToken && email && password) {
    authToken = await resolveToken(pbUrl, email, password)
  }

  if (!authToken) {
    log('❌ Credenciais do PocketBase não configuradas (PB_SERVICE_BFF_TOKEN ou PB_SERVICE_EMAIL+PASSWORD)', 'red')
    process.exit(1)
  }

  const charge = flags.charge
  const searchEmail = flags.email

  if (!charge && !searchEmail) {
    log('❌ Informe --charge ou --email', 'red')
    showHelp()
    process.exit(1)
  }

  log(`\n🔍 Buscando booking em ${pbUrl}...`, 'blue')

  let filter
  if (charge) {
    filter = `gateway_response ~ '${charge}'`
  } else {
    filter = `guest_email = '${searchEmail}'`
  }

  const bookings = await listBookings(pbUrl, authToken, filter)

  if (bookings.length === 0) {
    log('❌ Nenhum booking encontrado', 'red')
    process.exit(1)
  }

  for (const b of bookings) {
    log(`\n📋 Booking ${b.id}`, 'blue')
    log(`   Status: ${b.status}`, b.status === 'confirmed' ? 'green' : 'yellow')
    log(`   E-mail: ${b.guest_email || '(vazio)'}`, 'blue')
    log(`   Quarto: ${b.room_label || b.room_type || '(não informado)'}`, 'blue')
    log(`   Check-in: ${b.check_in} → Check-out: ${b.check_out}`, 'blue')
    log(`   Gateway: ${b.gateway_slug || '(vazio)'}`, 'blue')
    log(`   Valor: R$ ${(b.total_amount / 100).toFixed(2)}`, 'blue')
    log(`   Criado em: ${b.created}`, 'blue')

    const response = b.gateway_response
    if (response && typeof response === 'object') {
      const orderId = response.order?.id || response.id || '(não encontrado)'
      log(`   Order ID: ${orderId}`, 'blue')
    }

    if (b.status === 'confirmed') {
      log('   ✅ Booking confirmado', 'green')
    } else if (b.status === 'awaiting_payment') {
      log('   ⏳ Aguardando pagamento', 'yellow')
    } else if (b.status === 'payment_failed') {
      log('   ❌ Pagamento falhou', 'red')
    } else if (b.status === 'expired') {
      log('   ⏰ Reserva expirada', 'red')
    }
  }
}

main().catch((err) => {
  log(`\n❌ Erro: ${err.message}`, 'red')
  process.exit(1)
})
