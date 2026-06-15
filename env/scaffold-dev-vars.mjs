#!/usr/bin/env node
// ─────────────────────────────────────────────────────────────────────────────
// scaffold-dev-vars.mjs — gera/atualiza app/.dev.vars a partir do schema.
//
// - GERA (crypto) os tokens que SÃO NOSSOS (webhook tokens, secrets de cron) se
//   estiverem ausentes/vazios. Esses mesmos valores você copia pro painel do
//   provedor + dashboard do Cloudflare (prod).
// - Deixa PLACEHOLDER nas chaves que vêm de PROVEDOR (sk_live_, $aact_, pk_live_…)
//   — não dá pra gerar.
// - PRESERVA valores já preenchidos (merge idempotente; re-rodar é seguro).
// - NÃO apaga chaves fora do schema: move pra uma seção "fora do schema (revisar)".
// - Faz backup em app/.dev.vars.bak antes de escrever.
// - Bindings (ORDERS_KV/BUCKET) NÃO entram aqui (vêm do wrangler.toml).
//
// Uso (da raiz do repo):  node scripts/env/scaffold-dev-vars.mjs
//                         node scripts/env/scaffold-dev-vars.mjs --dry-run
// ─────────────────────────────────────────────────────────────────────────────
import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs'
import { randomBytes } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import { dirname, resolve } from 'node:path'

const HERE = dirname(fileURLToPath(import.meta.url))
const DEV_VARS = resolve(HERE, '../../app/.dev.vars')
const DRY = process.argv.includes('--dry-run')

const strong = () => randomBytes(24).toString('base64url') // ~32 chars url-safe

// class: var|secret · gen: gera valor forte se vazio · ph: placeholder · val: default fixo
const SCHEMA = [
  ['# Seletores de engine/gateway (override LOCAL; prod fica no wrangler.toml/dashboard)'],
  { k: 'BOOKING_ENGINE', cls: 'var', val: 'beds24', note: 'prod=pocketbase' },
  { k: 'PAYMENT_GATEWAY', cls: 'var', val: 'pagarme', note: 'prod=asaas' },
  { k: 'VITE_APP_ENV', cls: 'var', val: 'production' },

  ['# Beds24'],
  { k: 'BEDS24_REFRESH_TOKEN', cls: 'secret', ph: 'refresh token do painel Beds24' },
  { k: 'BEDS24_PROP_ID', cls: 'var', val: '334639' },
  { k: 'BEDS24_WEBHOOK_TOKEN', cls: 'secret', gen: true, note: 'use o MESMO no painel Beds24' },

  ['# Pagar.me (cartão)'],
  { k: 'PAGARME_API_KEY', cls: 'secret', ph: 'sk_test_… (sandbox) ou sk_live_… (prod)' },
  { k: 'VITE_PAGARME_PUBLIC_KEY', cls: 'var', ph: 'pk_test_… / pk_live_… (build-time)' },
  { k: 'PAGARME_WEBHOOK_USER', cls: 'var', val: 'fimdatrilha-webhook' },
  { k: 'PAGARME_WEBHOOK_PASSWORD', cls: 'secret', gen: true, note: 'use a MESMA no painel Pagar.me (Basic Auth)' },
  { k: 'PAGARME_RECIPIENT_BITFY', cls: 'secret', val: 're_cmer2dianlnch0l9tfiqyptgw', note: 'split 12% BITFY' },

  ['# Asaas (PIX)'],
  { k: 'ASAAS_API_URL', cls: 'var', val: 'https://api-sandbox.asaas.com/v3', note: 'prod=https://api.asaas.com/v3' },
  { k: 'ASAAS_API_KEY', cls: 'secret', ph: '$aact_… (chave da conta Asaas)' },
  { k: 'ASAAS_WEBHOOK_TOKEN', cls: 'secret', gen: true, note: 'OBRIGATÓRIO (MP-2); use o MESMO no painel Asaas' },

  ['# Resend (e-mail de confirmação)'],
  { k: 'RESEND_API_KEY', cls: 'secret', ph: 're_… (Resend)' },
  { k: 'RESEND_FROM_EMAIL', cls: 'var', val: 'reservas@fimdatrilha.com.br' },
  { k: 'OWNER_EMAIL', cls: 'var', ph: 'e-mail do dono p/ alertas' },

  ['# Turnstile (anti card-testing)'],
  { k: 'TURNSTILE_SECRET_KEY', cls: 'secret', ph: 'secret do Turnstile' },
  { k: 'VITE_TURNSTILE_SITE_KEY', cls: 'var', ph: 'site key do Turnstile (build-time)' },

  ['# Cron (só se testar /api/cron-runner local)'],
  { k: 'CRON_SHARED_SECRET', cls: 'secret', gen: true },
]

// ── parse do .dev.vars atual ──────────────────────────────────────────────────
const existing = new Map()
if (existsSync(DEV_VARS)) {
  for (const line of readFileSync(DEV_VARS, 'utf8').split('\n')) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)$/)
    if (!m) continue
    let v = m[2].trim()
    if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) v = v.slice(1, -1)
    existing.set(m[1], v)
  }
}
const schemaKeys = new Set(SCHEMA.filter((e) => !Array.isArray(e)).map((e) => e.k))
const isFilled = (v) => v != null && v !== '' && !v.startsWith('<<')

// ── resolve ───────────────────────────────────────────────────────────────────
const report = { gerados: [], preservados: [], placeholders: [], fora: [] }
const lines = ['# app/.dev.vars — gerado por scripts/env/scaffold-dev-vars.mjs. NÃO commitar.', '# Bindings (ORDERS_KV/BUCKET) NÃO ficam aqui — vêm do wrangler.toml.', '']

for (const e of SCHEMA) {
  if (Array.isArray(e)) { lines.push('', e[0]); continue }
  const cur = existing.get(e.k)
  let val, status
  if (isFilled(cur)) { val = cur; status = 'preservado'; report.preservados.push(e.k) }
  else if (e.gen) { val = strong(); status = 'gerado'; report.gerados.push(e.k) }
  else if (e.val) { val = e.val; status = 'default'; report.preservados.push(e.k) }
  else { val = `<<${e.ph || 'PREENCHER'}>>`; status = 'placeholder'; report.placeholders.push(e.k) }
  const tag = e.gen ? ' (gerado p/ copiar no painel)' : e.note ? ` (${e.note})` : ''
  if (e.note && !e.gen) lines.push(`# ${e.note}`)
  lines.push(`${e.k}="${val}"`)
}

// chaves fora do schema (não apaga — preserva e flaga)
const orphans = [...existing.keys()].filter((k) => !schemaKeys.has(k))
if (orphans.length) {
  lines.push('', '# ── fora do schema (revisar — possivelmente mortas, ex.: CLOUDFLARE_* bindings) ──')
  for (const k of orphans) { lines.push(`# ${k}="${existing.get(k)}"`); report.fora.push(k) }
}

const content = lines.join('\n') + '\n'

// ── escreve (com backup) ──────────────────────────────────────────────────────
if (DRY) {
  console.log('[dry-run] não escreveu. Prévia:\n')
  console.log(content)
} else {
  mkdirSync(dirname(DEV_VARS), { recursive: true })
  if (existsSync(DEV_VARS)) writeFileSync(DEV_VARS + '.bak', readFileSync(DEV_VARS))
  writeFileSync(DEV_VARS, content)
}

// ── relatório (sem vazar valores) ─────────────────────────────────────────────
const fmt = (a) => (a.length ? a.join(', ') : '—')
console.log('\n=== scaffold .dev.vars ===')
console.log(`✔ gerados (tokens nossos — copie pros painéis): ${fmt(report.gerados)}`)
console.log(`✔ preservados/defaults: ${report.preservados.length} chaves`)
console.log(`▢ placeholders a PREENCHER (vêm de provedor): ${fmt(report.placeholders)}`)
console.log(`⚠ fora do schema (comentadas, revisar): ${fmt(report.fora)}`)
if (!DRY) console.log(`\nescrito em app/.dev.vars (backup em app/.dev.vars.bak)`)
