// Cria os 7 quartos (ROOMS_PAYLOAD) na propriedade existente, via factory Provisioner.
// Lê BEDS24_PROP_ID do app/.dev.vars (ou aceita como argumento).
// Ao final, imprime o bloco pronto pra colar em room-map.ts.
//
//   pnpm tsx scripts/beds24/create-rooms.ts            (usa BEDS24_PROP_ID do .dev.vars)
//   pnpm tsx scripts/beds24/create-rooms.ts 123456     (propId via argumento)
//
// ⚠️ MUTAÇÃO REAL: adiciona quartos à propriedade. Rode uma vez só.
import '../../app/src/lib/booking/engines/beds24/Beds24Provisioner' // side-effect: registra 'beds24'
import { createProvisioner } from '../../app/src/lib/booking/provisioning/Provisioner'
import { beds24ConfigFromEnv, env } from './_env'

async function main() {
  const argPropId = process.argv[2]
  const propId = Number(argPropId || env('BEDS24_PROP_ID'))
  if (!propId) {
    throw new Error('Falta BEDS24_PROP_ID (em app/.dev.vars) ou passe como argumento.')
  }

  const provisioner = createProvisioner({ slug: 'beds24', ...beds24ConfigFromEnv() })
  const rooms = await provisioner.createRooms(propId)

  console.log(`✅ ${rooms.length} quartos criados na propriedade ${propId}.\n`)
  console.log('Cole isto em app/src/lib/booking/engines/beds24/room-map.ts (BEDS24_ROOM_MAP):\n')
  console.log('export const BEDS24_ROOM_MAP: Record<string, number> = {')
  for (const r of rooms) {
    const flag = r.roomId ? '' : '  // ⚠️ roomId não capturado — confira no painel'
    console.log(`  '${r.slug}': ${r.roomId},${flag}`)
  }
  console.log('}')
}

main().catch((e) => {
  console.error('❌', e.message ?? e)
  process.exit(1)
})
