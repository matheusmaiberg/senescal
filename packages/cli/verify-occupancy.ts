/**
 * Prova do anti-overbooking contra o PocketBase real.
 * Roda claims SIMULTÂNEOS e confirma que o índice UNIQUE recusa a dupla reserva.
 *
 * Rodar:  npx tsx scripts/verify-occupancy.ts
 * Usa datas no futuro distante (2099) + limpa tudo no fim — não afeta reservas reais.
 *
 * Env (.env.local): PB_URL + PB_SUPERUSER_EMAIL/PASSWORD (mapeados pra service).
 */
import { readFile } from 'fs/promises'
import path from 'path'
import { fileURLToPath } from 'url'
import {
  claimUnit,
  getAvailability,
  releaseOccupancy,
} from '../app/functions/api/_lib/occupancy'
import type { PbEnv } from '../app/functions/api/_lib/pb-admin'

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

let pass = 0,
  fail = 0
const check = (label: string, cond: boolean) => {
  if (cond) { pass++; console.log(`  ✓ ${label}`) }
  else { fail++; console.log(`  ✗ ${label}  <-- FALHOU`) }
}

async function main() {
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

  const CI = '2099-01-10',
    CO = '2099-01-12' // 2 noites no futuro distante
  const refs: string[] = []
  const mkref = (s: string) => { const r = `test-occ-${s}`; refs.push(r); return r }

  try {
    console.log('\n🔬 Anti-overbooking (PB real, datas 2099)\n')

    // 1) FAMÍLIA = 1 unidade (apto-8): 2 claims SIMULTÂNEOS → 1 ok, 1 esgotado
    console.log('— Família (1 unidade) · 2 claims simultâneos:')
    const [a, b] = await Promise.all([
      claimUnit(env, 'familia', CI, CO, mkref('fam-A')),
      claimUnit(env, 'familia', CI, CO, mkref('fam-B')),
    ])
    const famOk = [a, b].filter((x) => x.ok).length
    const famNo = [a, b].filter((x) => !x.ok && x.reason === 'no_availability').length
    check('exatamente 1 claim ok', famOk === 1)
    check('exatamente 1 esgotado (409)', famNo === 1)

    // 2) Disponibilidade família = 0 livre depois do claim
    const av1 = await getAvailability(env, CI, CO)
    const fam = av1.find((t) => t.slug === 'apto-8')!
    check('availability apto-8 (família) free=0 / available=false', fam.free === 0 && !fam.available)

    // 3) ESPECIAL = 3 unidades (apto-5/6/7): 4 claims simultâneos → 3 ok (distintos), 1 esgotado
    console.log('— Especial (3 unidades) · 4 claims simultâneos:')
    const results = await Promise.all(
      ['e1', 'e2', 'e3', 'e4'].map((s) => claimUnit(env, 'especial', CI, CO, mkref(s))),
    )
    const okUnits = results.filter((r) => r.ok).map((r) => r.unit!)
    const noCount = results.filter((r) => !r.ok && r.reason === 'no_availability').length
    check('exatamente 3 claims ok', okUnits.length === 3)
    check('exatamente 1 esgotado (409)', noCount === 1)
    check('os 3 apartamentos são DISTINTOS (sem dupla reserva)', new Set(okUnits).size === 3)

    // 4) availability especial = 0 livre; refúgio (não tocado) segue livre
    const av2 = await getAvailability(env, CI, CO)
    check('especial (apto-5/6/7) todos free=0', ['apto-5', 'apto-6', 'apto-7'].every((s) => av2.find((t) => t.slug === s)?.free === 0))
    check('refúgio (apto-2, não reservado) ainda livre', av2.find((t) => t.slug === 'apto-2')!.available)

    // 5) Liberar a família → volta a ter vaga
    await releaseOccupancy(env, refs.find((r) => r.includes('fam-A')) ?? '')
    await releaseOccupancy(env, refs.find((r) => r.includes('fam-B')) ?? '')
    const av3 = await getAvailability(env, CI, CO)
    check('após liberar, apto-8 (família) volta a ter vaga', av3.find((t) => t.slug === 'apto-8')!.available)
  } finally {
    // limpeza total
    for (const r of refs) await releaseOccupancy(env, r).catch(() => {})
    console.log('\n🧹 Holds de teste removidos.')
  }

  console.log(`\n📊 ${pass} passaram · ${fail} falharam`)
  if (fail > 0) process.exit(1)
  console.log('✅ Anti-overbooking PROVADO contra o banco real.\n')
}

main().catch((e) => { console.error('❌', e); process.exit(1) })
