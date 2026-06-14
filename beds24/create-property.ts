// Cria a propriedade no Beds24 (via factory Provisioner) usando PROPERTY_PAYLOAD
// de provisioning-constants.ts. Imprime o BEDS24_PROP_ID gerado.
//
//   pnpm tsx scripts/beds24/create-property.ts
//
// ⚠️ MUTAÇÃO REAL: cria uma propriedade na conta Beds24. Rode uma vez só.
import '../../app/src/lib/booking/engines/beds24/Beds24Provisioner' // side-effect: registra 'beds24'
import { createProvisioner } from '../../app/src/lib/booking/provisioning/Provisioner'
import { beds24ConfigFromEnv } from './_env'

async function main() {
  const provisioner = createProvisioner({ slug: 'beds24', ...beds24ConfigFromEnv() })

  // Guarda-chuva: se já existir propriedade, avisa antes de duplicar.
  const existing = await provisioner.listInventory()
  if (existing.length > 0) {
    console.log('⚠️  Já existe propriedade na conta:')
    for (const p of existing) console.log(`   - ${p.propertyName} (id ${p.propertyId})`)
    console.log('Abortando pra não duplicar. Apague no painel ou ajuste o script se for intencional.')
    return
  }

  const { propertyId, name } = await provisioner.createProperty()
  console.log(`✅ Propriedade criada: "${name}"  →  BEDS24_PROP_ID=${propertyId}`)
  console.log('\nPróximo passo:')
  console.log(`  1. Coloque BEDS24_PROP_ID="${propertyId}" em app/.dev.vars`)
  console.log('  2. Rode: pnpm tsx scripts/beds24/create-rooms.ts')
}

main().catch((e) => {
  console.error('❌', e.message ?? e)
  process.exit(1)
})
