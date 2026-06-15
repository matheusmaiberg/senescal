/**
 * Prova: bloqueio de dono sincroniza com a disponibilidade E com o booking.
 * Um quarto bloqueado pelo dono some da vitrine (getAvailability) e NÃO pode ser
 * reservado (claimUnit recusa). Ao desbloquear, volta. Datas 2099 + limpa no fim.
 *
 * Rodar: npx tsx scripts/verify-owner-block-sync.ts
 */
import { readFile } from 'fs/promises'
import path from 'path'
import { fileURLToPath } from 'url'
import {
  claimUnit,
  getAvailability,
  releaseOccupancy,
  writeOwnerBlock,
  removeOwnerBlock,
  ownerBlockRef,
} from '../app/functions/api/_lib/occupancy'
import { pbFindMany, pbFilterValue, type PbEnv } from '../app/functions/api/_lib/pb-admin'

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

  const CI = '2099-03-10', CO = '2099-03-12' // 2 noites
  const B_MEL = 'test-ob-mel'   // bloqueio do dono em apto-3 (mel-premium, 1 unidade)
  const B_INCL = 'test-ob-incl' // teste de data inclusiva
  const B_SKIP = 'test-ob-skip' // teste de noite já reservada
  const G1 = 'test-guest-mel', G2 = 'test-guest-mel2', GE = 'test-guest-esp'

  try {
    console.log('\n🔬 Sincronização de bloqueio do dono (PB real, datas 2099)\n')

    // 1) Dono bloqueia o apto-3 (única unidade mel-premium)
    console.log('— Dono bloqueia apto-3 (mel-premium, 1 unidade):')
    const r1 = await writeOwnerBlock(env, 'apto-3', B_MEL, CI, CO)
    check('writeOwnerBlock ok', r1.ok)
    check('3 noites bloqueadas (10,11,12 — end inclusivo)', r1.blocked === 3)

    // 2) Vitrine esconde mel-premium na data
    const av1 = await getAvailability(env, CI, CO)
    const mel1 = av1.find((t) => t.slug === 'apto-3')!
    check('disponibilidade: apto-3 (mel-premium) free=0 / esgotado', mel1.free === 0 && !mel1.available)

    // 3) CHAVE: hóspede NÃO consegue reservar o quarto bloqueado
    const claimBlocked = await claimUnit(env, 'mel-premium', CI, CO, G1)
    check('claimUnit recusa (no_availability) o quarto bloqueado', !claimBlocked.ok && claimBlocked.reason === 'no_availability')

    // 4) Dono desbloqueia → volta a aparecer e a ser reservável
    console.log('— Dono desbloqueia:')
    await removeOwnerBlock(env, B_MEL)
    const av2 = await getAvailability(env, CI, CO)
    const mel2 = av2.find((t) => t.slug === 'apto-3')!
    check('disponibilidade: apto-3 (mel-premium) free=1 de novo', mel2.free === 1 && mel2.available)
    const claimFree = await claimUnit(env, 'mel-premium', CI, CO, G2)
    check('claimUnit agora reserva normalmente', claimFree.ok)

    // 5) Data INCLUSIVA: bloquear D..D bloqueia exatamente 1 noite
    console.log('— Data inclusiva (start = end):')
    const rIncl = await writeOwnerBlock(env, 'apto-5', B_INCL, '2099-03-20', '2099-03-20')
    check('bloqueio de 1 dia = 1 noite', rIncl.ok && rIncl.blocked === 1)

    // 6) Noite já reservada por hóspede → bloqueio PULA (reserva tem precedência)
    console.log('— Noite já reservada → bloqueio pula:')
    const cE = await claimUnit(env, 'especial', '2099-03-25', '2099-03-27', GE)
    check('hóspede reservou um apto especial', cE.ok)
    // hóspede ocupa 25 e 26 (claim é exclusivo no checkout); o bloqueio 25..27 inclui
    // 27 (livre) e pula 25/26 (reservadas) → 2 puladas, 1 bloqueada.
    const rSkip = await writeOwnerBlock(env, cE.unit!, B_SKIP, '2099-03-25', '2099-03-27')
    check('pula as 2 noites já reservadas e bloqueia só a 27 livre', rSkip.ok && rSkip.skippedBooked === 2 && rSkip.blocked === 1)
  } finally {
    await Promise.all([
      removeOwnerBlock(env, B_MEL).catch(() => {}),
      removeOwnerBlock(env, B_INCL).catch(() => {}),
      removeOwnerBlock(env, B_SKIP).catch(() => {}),
      releaseOccupancy(env, G1).catch(() => {}),
      releaseOccupancy(env, G2).catch(() => {}),
      releaseOccupancy(env, GE).catch(() => {}),
      releaseOccupancy(env, ownerBlockRef(B_MEL)).catch(() => {}),
    ])
    console.log('\n🧹 Linhas de teste removidas.')
  }

  console.log(`\n📊 ${pass} passaram · ${fail} falharam`)
  if (fail > 0) { console.log('❌ Sincronização FALHOU.'); process.exit(1) }
  console.log('✅ Bloqueio de dono sincronizado: some da vitrine E barra o booking.')
}

main().catch((e) => { console.error(e); process.exit(1) })
