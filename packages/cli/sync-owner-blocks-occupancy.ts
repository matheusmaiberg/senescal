/**
 * Backfill: sincroniza os bloqueios de dono JÁ existentes (rooms.specialPeriods,
 * source 'owner') pra room_occupancy, pra que a disponibilidade e o claimUnit os
 * respeitem. Idempotente (UNIQUE pula o que já existe). Roda 1x após o deploy do
 * dual-write; depois, cada novo block/unblock no painel já sincroniza sozinho.
 *
 * Uso:
 *   npx tsx scripts/sync-owner-blocks-occupancy.ts --dry-run
 *   npx tsx scripts/sync-owner-blocks-occupancy.ts
 */
import { readFile } from 'fs/promises'
import path from 'path'
import { fileURLToPath } from 'url'
import { writeOwnerBlock } from '../app/functions/api/_lib/occupancy'
import { apartmentSlugForRoom } from '../app/src/data/room-types'
import { pbFindMany, type PbEnv } from '../app/functions/api/_lib/pb-admin'

const __dirname = path.dirname(fileURLToPath(import.meta.url))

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

interface SpecialPeriod {
  id?: string
  source?: string
  available?: boolean
  dateRange?: { start?: string; end?: string }
}

function parseMeta(raw: unknown): { pricing?: { specialPeriods?: SpecialPeriod[] } } {
  if (typeof raw === 'string') {
    try {
      return JSON.parse(raw) ?? {}
    } catch {
      return {}
    }
  }
  return (raw ?? {}) as { pricing?: { specialPeriods?: SpecialPeriod[] } }
}

async function main() {
  const DRY_RUN = process.argv.includes('--dry-run')
  const raw = await loadEnv()
  const env: PbEnv = {
    PB_URL: raw.PB_URL,
    PB_SERVICE_EMAIL: raw.PB_SUPERUSER_EMAIL,
    PB_SERVICE_PASSWORD: raw.PB_SUPERUSER_PASSWORD,
  }
  if (!env.PB_URL || !env.PB_SERVICE_PASSWORD) {
    console.error('❌ Faltam PB_URL / PB_SUPERUSER_PASSWORD no .env.local')
    process.exit(1)
  }

  console.log(`\n🔄 Sincronizando bloqueios de dono → room_occupancy${DRY_RUN ? ' (DRY RUN)' : ''}\n`)
  const rooms = await pbFindMany(env, 'rooms', '', { perPage: 50 })
  let totalBlocks = 0
  let synced = 0
  let skippedUnits = 0

  for (const rec of rooms) {
    const slug = String(rec.slug ?? '')
    const meta = parseMeta(rec.metadata_json)
    const periods = Array.isArray(meta.pricing?.specialPeriods) ? meta.pricing!.specialPeriods! : []
    const blocks = periods.filter((p) => p && p.source === 'owner' && p.available === false)
    if (!blocks.length) continue
    const unit = apartmentSlugForRoom(slug)
    if (!unit) {
      skippedUnits += blocks.length
      console.log(`  ⊘ ${slug}: ${blocks.length} bloqueio(s) — não é unidade reservável (ignorado)`)
      continue
    }
    for (const b of blocks) {
      totalBlocks++
      const start = b.dateRange?.start ?? ''
      const end = b.dateRange?.end ?? ''
      const id = b.id ?? ''
      if (!id || !start || !end) {
        console.log(`  ⚠ ${slug}: bloqueio sem id/datas — pulado`)
        continue
      }
      if (DRY_RUN) {
        console.log(`  + ${slug} → ${unit}: ${start}..${end} (id ${id.slice(0, 8)})`)
        continue
      }
      const r = await writeOwnerBlock(env, unit, id, start, end)
      synced++
      console.log(`  ✓ ${slug} → ${unit}: ${start}..${end} · ${r.blocked} noite(s)${r.skippedBooked ? ` (${r.skippedBooked} já ocupada)` : ''}`)
    }
  }

  console.log(`\n📊 ${totalBlocks} bloqueio(s) reservável(is) · ${DRY_RUN ? '(dry-run)' : `${synced} sincronizado(s)`} · ${skippedUnits} em quartos não-reserváveis`)
  console.log(DRY_RUN ? '\n✓ Dry-run. Pra aplicar: npx tsx scripts/sync-owner-blocks-occupancy.ts\n' : '\n✅ Bloqueios de dono sincronizados.\n')
}

main().catch((e) => { console.error('❌', e instanceof Error ? e.message : e); process.exit(1) })
