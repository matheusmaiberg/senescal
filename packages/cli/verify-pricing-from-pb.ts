/**
 * Prova que o servidor COBRA o preço que o dono edita no painel (PocketBase),
 * não o preço hardcoded do código.
 *
 * Edita temporariamente o preço de um apto no PB, confirma que computeStayTotalCents
 * usa o novo valor, e restaura. Também confirma o fallback pro código sem PB.
 *
 * Rodar: npx tsx scripts/verify-pricing-from-pb.ts
 */
import { readFile } from 'fs/promises'
import path from 'path'
import { fileURLToPath } from 'url'
import { computeStayTotalCents } from '../app/functions/api/_lib/pricing'
import { ROOM_TYPES } from '../app/src/data/room-types'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const SLUG = 'apto-5' // baixa temporada padrão R$360
const TEST_LOW = 137 // preço distintivo de teste
const CI = '2099-07-10', CO = '2099-07-12' // 2 noites, julho = BAIXA temporada → usa priceLow

async function loadEnv(): Promise<Record<string, string>> {
  try {
    const c = await readFile(path.join(__dirname, '..', '.env.local'), 'utf-8')
    const e: Record<string, string> = {}
    for (const line of c.split('\n')) {
      const t = line.trim()
      if (!t || t.startsWith('#')) continue
      const i = t.indexOf('=')
      if (i === -1) continue
      e[t.slice(0, i).trim()] = t.slice(i + 1).trim().replace(/^["']|["']$/g, '')
    }
    return e
  } catch {
    return {}
  }
}

async function resolveToken(pbUrl: string, env: Record<string, string>): Promise<string> {
  const identity = String(env.PB_SUPERUSER_EMAIL || '').trim()
  const password = String(env.PB_SUPERUSER_PASSWORD || '').trim()
  if (!identity || !password) return ''
  const res = await fetch(`${pbUrl}/api/collections/_superusers/auth-with-password`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ identity, password }),
  })
  if (!res.ok) throw new Error(`Login superuser falhou (${res.status})`)
  return ((await res.json()) as { token: string }).token
}

let pass = 0, fail = 0
const check = (label: string, cond: boolean) => {
  if (cond) { pass++; console.log(`  ✓ ${label}`) } else { fail++; console.log(`  ✗ ${label}  <-- FALHOU`) }
}

async function main() {
  const raw = await loadEnv()
  const PB_URL = String(raw.PB_URL || '').replace(/\/$/, '')
  if (!PB_URL) { console.error('❌ PB_URL ausente.'); process.exit(1) }
  const token = await resolveToken(PB_URL, raw)
  if (!token) { console.error('❌ Sem superuser.'); process.exit(1) }
  const headers = { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` }

  console.log('\n🔬 Preço do servidor vem do PocketBase (painel do dono)\n')

  // Acha o registro do apto-5 + preço original.
  const getRes = await fetch(`${PB_URL}/api/collections/room_types/records?filter=${encodeURIComponent(`slug="${SLUG}"`)}&perPage=1`, { headers })
  const rec = ((await getRes.json()) as { items: Array<{ id: string; price_low: number; metadata_json: { priceLow?: number } }> }).items?.[0]
  if (!rec) { console.error(`❌ ${SLUG} não encontrado no PB.`); process.exit(1) }
  const origLow = rec.price_low
  const codeDefault = ROOM_TYPES.find((t) => t.slug === SLUG)!.priceLow

  try {
    // 1) Edita o preço no PB (simula o Gui mudando no painel)
    const meta = { ...rec.metadata_json, priceLow: TEST_LOW }
    const patch = await fetch(`${PB_URL}/api/collections/room_types/records/${rec.id}`, {
      method: 'PATCH', headers, body: JSON.stringify({ price_low: TEST_LOW, metadata_json: meta }),
    })
    check('preço editado no PB (PATCH ok)', patch.ok)

    // 2) Servidor cobra o preço NOVO do PB (137 × 2 noites)
    const q = await computeStayTotalCents({ roomType: SLUG, checkIn: CI, checkOut: CO }, { PB_URL })
    check('quote ok', q.ok)
    check(`cobra o preço do PAINEL (R$${TEST_LOW} × 2 = ${TEST_LOW * 2 * 100} cents)`, q.ok && q.totalCents === TEST_LOW * 2 * 100)
    check('NÃO cobra o preço hardcoded do código', q.ok && q.totalCents !== codeDefault * 2 * 100)
  } finally {
    // 3) Restaura o preço original
    const meta = { ...rec.metadata_json, priceLow: origLow }
    await fetch(`${PB_URL}/api/collections/room_types/records/${rec.id}`, {
      method: 'PATCH', headers, body: JSON.stringify({ price_low: origLow, metadata_json: meta }),
    }).catch(() => {})
    console.log(`  ↺ preço de ${SLUG} restaurado pra R$${origLow}`)
  }

  // 4) Fallback: sem PB_URL → usa o default do código
  const qf = await computeStayTotalCents({ roomType: SLUG, checkIn: CI, checkOut: CO }, {})
  check(`fallback sem PB usa o código (R$${codeDefault})`, qf.ok && qf.totalCents === codeDefault * 2 * 100)

  console.log(`\n📊 ${pass} passaram · ${fail} falharam`)
  if (fail > 0) { console.log('❌ FALHOU.'); process.exit(1) }
  console.log('✅ O servidor cobra o preço que o dono edita no painel.')
}

main().catch((e) => { console.error(e); process.exit(1) })
