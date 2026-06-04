/**
 * Adiciona UNIQUE(booking, date) PARCIAL à collection room_occupancy.
 *
 * Por quê: blinda a corrida em que 2 webhooks pagos do MESMO booking re-seguram
 * unidades diferentes — um booking nunca pode ocupar 2 apartamentos na mesma data.
 * Parcial (WHERE booking != '') pra não afetar eventuais linhas sem booking.
 *
 * Uso:
 *   npx tsx scripts/add-occupancy-booking-index.ts --dry-run
 *   npx tsx scripts/add-occupancy-booking-index.ts
 *
 * Env (.env.local): PB_URL + PB_SUPERUSER_EMAIL + PB_SUPERUSER_PASSWORD.
 */
import { readFile } from 'fs/promises'
import path from 'path'
import { fileURLToPath } from 'url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const PROJECT_ROOT = path.join(__dirname, '..')
const INDEX_NAME = 'idx_room_occupancy_booking_date'
const INDEX_SQL =
  "CREATE UNIQUE INDEX `idx_room_occupancy_booking_date` ON `room_occupancy` (`booking`, `date`) WHERE `booking` != ''"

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
  const PB_URL = String(env.PB_URL || env.VITE_PB_URL || '').replace(/\/$/, '')
  if (!PB_URL) { console.error('❌ PB_URL ausente em .env.local.'); process.exit(1) }
  const TOKEN = await resolveToken(PB_URL, env)
  if (!TOKEN) { console.error('❌ Sem login superuser (PB_SUPERUSER_EMAIL/PASSWORD).'); process.exit(1) }
  const headers = { 'Content-Type': 'application/json', Authorization: `Bearer ${TOKEN}` }

  console.log(`\n🔒 UNIQUE(booking,date) parcial em room_occupancy${DRY_RUN ? ' (DRY RUN)' : ''}`)
  console.log(`📍 ${PB_URL}`)

  const getRes = await fetch(`${PB_URL}/api/collections/room_occupancy`, { headers })
  if (!getRes.ok) throw new Error(`GET room_occupancy: ${getRes.status} ${await getRes.text()}`)
  const col = (await getRes.json()) as { id: string; indexes?: string[] }
  const current = col.indexes ?? []
  if (current.some((s) => s.includes(INDEX_NAME))) {
    console.log('  = índice já existe — nada a fazer.\n')
    return
  }

  if (DRY_RUN) {
    console.log('  + adicionaria:', INDEX_SQL)
    console.log('\n✓ Dry-run. Pra aplicar: npx tsx scripts/add-occupancy-booking-index.ts\n')
    return
  }

  const patch = await fetch(`${PB_URL}/api/collections/room_occupancy`, {
    method: 'PATCH',
    headers,
    body: JSON.stringify({ indexes: [...current, INDEX_SQL] }),
  })
  if (!patch.ok) throw new Error(`PATCH room_occupancy: ${patch.status} ${await patch.text()}`)
  console.log('  + índice criado. Um booking não pode mais ocupar 2 unidades na mesma data.\n')
}

main().catch((e) => { console.error('❌', e instanceof Error ? e.message : e); process.exit(1) })
