/**
 * Prova do fix RE-ENTRANTE do confirmOccupancy (anti-overbooking em pagamento lento).
 *
 * Cenário do bug: PIX/cartão confirma DEPOIS do hold expirar → a limpeza lazy já
 * apagou as linhas `held` → o webhook confirmava o booking SEM bloquear a data.
 * O fix: se não há held, confirmOccupancy re-segura uma unidade do tipo e confirma.
 *
 * Rodar:  npx tsx scripts/verify-confirm-reentrant.ts
 * Datas no futuro distante (2099) + limpa tudo no fim — não afeta reservas reais.
 */
import { readFile } from 'fs/promises'
import path from 'path'
import { fileURLToPath } from 'url'
import {
  claimUnit,
  confirmOccupancy,
  releaseOccupancy,
  getAvailability,
} from '../app/functions/api/_occupancy'
import { pbFindMany, pbDelete, pbFilterValue, type PbEnv } from '../app/functions/api/_pb-admin'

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

const confirmedCount = async (env: PbEnv, ref: string) =>
  (await pbFindMany(env, 'room_occupancy', `booking = ${pbFilterValue(ref)} && status = "confirmed"`, { perPage: 200 })).length
const heldRows = async (env: PbEnv, ref: string) =>
  pbFindMany(env, 'room_occupancy', `booking = ${pbFilterValue(ref)} && status = "held"`, { perPage: 200 })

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

  const CI = '2099-02-10',
    CO = '2099-02-12' // 2 noites
  const R1 = 'test-reentrant-happy'
  const R2 = 'test-reentrant-expired'
  const R3 = 'test-reentrant-ghost'
  const R4 = 'test-reentrant-race'

  try {
    console.log('\n🔬 confirmOccupancy re-entrante (PB real, datas 2099)\n')

    // 1) HAPPY PATH: claim → confirm normal (há held) → vira confirmed
    console.log('— Caminho normal (hold existe):')
    const c1 = await claimUnit(env, 'familia', CI, CO, R1)
    check('claim família ok', c1.ok)
    await confirmOccupancy(env, R1)
    check('2 noites confirmadas', (await confirmedCount(env, R1)) === 2)
    check('nenhum hold restante', (await heldRows(env, R1)).length === 0)
    const avA = await getAvailability(env, CI, CO)
    check('família free=0 após confirmar', avA.find((t) => t.slug === 'familia')!.free === 0)

    // 2) FIX: hold expirou (apagado) ANTES de confirmar → re-segura + confirma
    console.log('\n— Fix re-entrante (hold sumiu antes do pagamento confirmar):')
    const c2 = await claimUnit(env, 'refugio', CI, CO, R2)
    check('claim refúgio ok', c2.ok)
    // simula expiração lazy: apaga as linhas held de R2
    const held2 = await heldRows(env, R2)
    await Promise.all(held2.map((r) => pbDelete(env, 'room_occupancy', String(r.id)).catch(() => {})))
    check('held de R2 apagado (simula expiração)', (await heldRows(env, R2)).length === 0)
    check('R2 sem nenhuma linha (booking ficaria SEM bloqueio)', (await confirmedCount(env, R2)) === 0)
    // webhook confirma COM fallback (tipo + datas do booking)
    await confirmOccupancy(env, R2, { roomType: 'refugio', checkIn: CI, checkOut: CO })
    check('FIX: 2 noites recriadas como confirmed', (await confirmedCount(env, R2)) === 2)
    const avB = await getAvailability(env, CI, CO)
    const refB = avB.find((t) => t.slug === 'refugio')!
    check('refúgio teve 1 unidade ocupada (free caiu)', refB.free === refB.total - 1)

    // 3) IDEMPOTÊNCIA: webhook duplicado não recria/duplica
    console.log('\n— Idempotência (webhook duplicado):')
    await confirmOccupancy(env, R2, { roomType: 'refugio', checkIn: CI, checkOut: CO })
    check('continua com exatamente 2 noites (sem duplicar)', (await confirmedCount(env, R2)) === 2)

    // 4) SEM fallback e sem held/confirmed → no-op silencioso (não cria nada)
    console.log('\n— Sem fallback e sem dados → no-op:')
    await confirmOccupancy(env, R3)
    check('nada criado p/ ref inexistente', (await confirmedCount(env, R3)) === 0)

    // 5) CORRIDA: 2 confirms concorrentes do MESMO booking após hold expirar.
    //    UNIQUE(booking,date) impede ocupar 2 unidades (não pode virar 4 linhas / 2 aptos).
    console.log('\n— Corrida: 2 webhooks pagos concorrentes (mesmo booking):')
    const c5 = await claimUnit(env, 'refugio', CI, CO, R4)
    check('claim refúgio ok', c5.ok)
    const held5 = await heldRows(env, R4)
    await Promise.all(held5.map((r) => pbDelete(env, 'room_occupancy', String(r.id)).catch(() => {})))
    await Promise.all([
      confirmOccupancy(env, R4, { roomType: 'refugio', checkIn: CI, checkOut: CO }),
      confirmOccupancy(env, R4, { roomType: 'refugio', checkIn: CI, checkOut: CO }),
    ])
    const rowsR4 = await pbFindMany(env, 'room_occupancy', `booking = ${pbFilterValue(R4)} && status = "confirmed"`, { perPage: 200 })
    const distinctRooms = new Set(rowsR4.map((r) => String(r.room))).size
    check('exatamente 2 noites confirmadas (não 4)', rowsR4.length === 2)
    check('em UMA única unidade (sem dupla ocupação)', distinctRooms === 1)
  } finally {
    await Promise.all([R1, R2, R3, R4].map((r) => releaseOccupancy(env, r).catch(() => {})))
    console.log('\n🧹 Linhas de teste removidas.')
  }

  console.log(`\n📊 ${pass} passaram · ${fail} falharam`)
  if (fail > 0) { console.log('❌ Fix re-entrante FALHOU.'); process.exit(1) }
  console.log('✅ confirmOccupancy re-entrante PROVADO — reserva paga nunca fica sem bloqueio.')
}

main().catch((e) => { console.error(e); process.exit(1) })
