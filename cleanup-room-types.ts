/**
 * Limpa registros OBSOLETOS da collection room_types no PB.
 *
 * O PB foi seedado com o modelo antigo (casal/triplo/suite). O modelo atual são os
 * 4 grupos (familia/mel-premium/refugio/especial) em app/src/data/room-types.ts.
 * Este script APAGA os registros cujo slug não está no modelo atual, pra o painel do
 * Gui e o site (/api/rooms) mostrarem só os quartos corretos. Depois, rode o seed.
 *
 * Uso:
 *   npx tsx scripts/cleanup-room-types.ts --dry-run
 *   npx tsx scripts/cleanup-room-types.ts
 */
import { readFile } from 'fs/promises'
import path from 'path'
import { fileURLToPath } from 'url'
import { ROOM_TYPES } from '../app/src/data/room-types'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const PROJECT_ROOT = path.join(__dirname, '..')
const KEEP = new Set(ROOM_TYPES.map((r) => r.slug)) // slugs válidos (modelo atual)

async function loadEnv(): Promise<Record<string, string>> {
  try {
    const content = await readFile(path.join(PROJECT_ROOT, '.env.local'), 'utf-8')
    const env: Record<string, string> = {}
    for (const line of content.split('\n')) {
      const t = line.trim()
      if (!t || t.startsWith('#')) continue
      const eq = t.indexOf('=')
      if (eq === -1) continue
      env[t.slice(0, eq).trim()] = t.slice(eq + 1).trim().replace(/^["']|["']$/g, '')
    }
    return env
  } catch {
    return {}
  }
}

async function resolveToken(pbUrl: string, env: Record<string, string>): Promise<string> {
  const direct = String(env.PB_SERVICE_BFF_TOKEN || env.PB_SUPERUSER_TOKEN || '').trim()
  if (direct && !direct.startsWith('COLE_')) return direct
  const identity = String(env.PB_SUPERUSER_EMAIL || '').trim()
  const password = String(env.PB_SUPERUSER_PASSWORD || '').trim()
  if (!identity || !password) return ''
  const res = await fetch(`${pbUrl}/api/collections/_superusers/auth-with-password`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ identity, password }),
  })
  if (!res.ok) throw new Error(`Login superuser falhou (${res.status}): ${await res.text()}`)
  return ((await res.json()) as { token: string }).token
}

async function main() {
  const DRY_RUN = process.argv.includes('--dry-run')
  const env = { ...(await loadEnv()), ...process.env }
  const PB_URL = String(env.PB_URL || env.VITE_PB_URL || '').trim().replace(/\/$/, '')
  if (!PB_URL) { console.error('❌ PB_URL ausente.'); process.exit(1) }
  const TOKEN = await resolveToken(PB_URL, env)
  if (!TOKEN) { console.error('❌ Sem credenciais de superuser no .env.local.'); process.exit(1) }
  const headers = { 'Content-Type': 'application/json', Authorization: `Bearer ${TOKEN}` }

  console.log(`\n🧹 Limpeza de room_types obsoletos${DRY_RUN ? ' (DRY RUN)' : ''}`)
  console.log(`📍 ${PB_URL}`)
  console.log(`📦 Slugs válidos (mantém): ${[...KEEP].join(', ')}\n`)

  const res = await fetch(`${PB_URL}/api/collections/room_types/records?perPage=50`, { headers })
  if (!res.ok) throw new Error(`GET room_types: ${res.status} ${await res.text()}`)
  const items = ((await res.json()) as { items: Array<{ id: string; slug: string; label_pt?: string }> }).items ?? []

  let deleted = 0
  for (const rec of items) {
    if (KEEP.has(rec.slug)) {
      console.log(`  = ${String(rec.slug).padEnd(12)} mantido (modelo atual)`)
      continue
    }
    if (DRY_RUN) {
      console.log(`  ✗ ${String(rec.slug).padEnd(12)} APAGARIA ("${rec.label_pt ?? ''}", id ${rec.id})`)
      continue
    }
    const del = await fetch(`${PB_URL}/api/collections/room_types/records/${rec.id}`, { method: 'DELETE', headers })
    if (!del.ok && del.status !== 404) throw new Error(`DELETE ${rec.slug}: ${del.status} ${await del.text()}`)
    deleted++
    console.log(`  ✗ ${String(rec.slug).padEnd(12)} APAGADO ("${rec.label_pt ?? ''}")`)
  }

  console.log(`\n📊 ${items.length} registros · ${deleted} apagados${DRY_RUN ? ' (dry-run)' : ''}`)
  console.log(DRY_RUN ? '\n✓ Dry-run. Pra aplicar: npx tsx scripts/cleanup-room-types.ts\n' : '\n✅ Obsoletos removidos. Agora rode: npx tsx scripts/seed-room-types.mts\n')
}

main().catch((e) => { console.error('❌', e instanceof Error ? e.message : e); process.exit(1) })
