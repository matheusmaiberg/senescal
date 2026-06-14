// Lê o refresh token do app/.dev.vars, autentica na Beds24 e imprime
// propriedades + quartos com seus IDs (pra preencher BEDS24_PROP_ID e room-map.ts).
//
//   pnpm tsx scripts/beds24/fetch-ids.ts
import '../../app/src/lib/booking/engines/beds24/Beds24Provisioner' // side-effect: registra 'beds24'
import { createProvisioner } from '../../app/src/lib/booking/provisioning/Provisioner'
import { beds24ConfigFromEnv } from './_env'

async function main() {
  const provisioner = createProvisioner({ slug: 'beds24', ...beds24ConfigFromEnv() })
  const inv = await provisioner.listInventory()

  if (inv.length === 0) {
    console.log('⚠️  Nenhuma propriedade na conta. Rode create-property.ts e create-rooms.ts.')
    return
  }

  for (const p of inv) {
    console.log(`\n🏨 Propriedade: ${p.propertyName}  →  BEDS24_PROP_ID=${p.propertyId}`)
    if (p.rooms.length === 0) {
      console.log('   (sem quartos — rode create-rooms.ts)')
      continue
    }
    console.log('   Room IDs (pra room-map.ts):')
    for (const r of p.rooms) console.log(`     "${r.name}"  →  ${r.roomId}`)
  }
}

main().catch((e) => {
  console.error('❌', e.message ?? e)
  process.exit(1)
})
