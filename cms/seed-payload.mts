import dotenv from 'dotenv'
dotenv.config({ path: '.env.local' })

import { getPayload } from 'payload'
import config from '../../backend/src/payload.config.ts'
import fs from 'fs/promises'
import path from 'path'

const DATA_DIR = path.join(process.cwd(), '..', '..', 'app', 'src', 'data')
const PUBLIC_DIR = path.join(process.cwd(), '..', '..', 'app', 'public')

async function seed() {
  const payload = await getPayload({ config })
  const logs: string[] = []

  const files = await fs.readdir(DATA_DIR)
  const jsonFiles = files.filter((f) => f.endsWith('.json'))

  // Primeira passada: criar todas as entities sem relacionamentos
  const handleToId: Record<string, number> = {}

  for (const file of jsonFiles) {
    const categoryName = file.replace('.json', '')
    logs.push(`📁 ${categoryName}`)

    const content = await fs.readFile(path.join(DATA_DIR, file), 'utf-8')
    const entities = JSON.parse(content)

    for (const entity of entities) {
      try {
        // 1. Upload imagem principal (se existir)
        let imageId: number | undefined
        if (entity.image) {
          const imagePath = path.join(PUBLIC_DIR, entity.image)
          try {
            await fs.access(imagePath)
            const buffer = await fs.readFile(imagePath)
            const media = await payload.create({
              collection: 'media',
              data: { alt: entity.title },
              file: {
                data: buffer,
                name: path.basename(imagePath),
                size: buffer.length,
                mimetype: 'image/jpeg',
              },
            })
            imageId = media.id as number
            logs.push(`  📸 ${entity.title} → media ${imageId}`)
          } catch (e: any) {
            logs.push(`  ⚠️ imagem não encontrada/falhou: ${entity.image} (${e.message})`)
          }
        }

        // 2. Valores padrão para vilarejo
        const vilarejo = entity.vilarejo || 'geral'
        const vilarejoName = entity.vilarejoName || vilarejo

        // 3. Extrair campos base
        const baseFields = [
          'title', 'handle', 'subtitle', 'category', 'status',
          'vilarejo', 'vilarejoName', 'description', 'highlights', 'tips',
          'nearbyAttractions', 'googlePlaceId', 'googleMapsUrl',
          'image', 'gallery', 'seo', 'schemaOrg', 'geo',
        ]

        const specifics: Record<string, unknown> = {}
        for (const [key, value] of Object.entries(entity)) {
          if (!baseFields.includes(key) && value !== undefined && value !== null) {
            specifics[key] = value
          }
        }

        // 4. Criar entity (sem nearbyAttractions na primeira passada)
        const doc = await payload.create({
          collection: 'entities',
          data: {
            title: entity.title,
            handle: entity.handle,
            subtitle: entity.subtitle,
            category: entity.category,
            status: entity.status,
            vilarejo,
            vilarejoName,
            description: {
              root: {
                type: 'root',
                version: 1,
                direction: 'ltr',
                format: '',
                indent: 0,
                children: [
                  {
                    type: 'paragraph',
                    version: 1,
                    direction: 'ltr',
                    format: '',
                    indent: 0,
                    children: [{ type: 'text', version: 1, text: entity.description || '' }],
                  },
                ],
              },
            },
            highlights: entity.highlights?.map((h: string) => ({ item: h })) || [],
            tips: entity.tips?.map((t: string) => ({ item: t })) || [],
            googlePlaceId: entity.googlePlaceId || entity.googleMapsUrl || undefined,
            image: imageId,
            seo: entity.seo || {
              metaTitle: entity.title,
              metaDescription: entity.subtitle,
            },
            schemaOrg: entity.schemaOrg || {},
            geo: entity.geo || {},
            specifics,
          },
        })

        handleToId[entity.handle] = doc.id as number
        logs.push(`  ✅ entity ${doc.id}: ${entity.title}`)
      } catch (err: any) {
        logs.push(`  ❌ ${entity.title}: ${err.message}`)
      }
    }
  }

  // Segunda passada: atualizar nearbyAttractions
  logs.push('\n🔗 Atualizando relacionamentos...')
  for (const file of jsonFiles) {
    const content = await fs.readFile(path.join(DATA_DIR, file), 'utf-8')
    const entities = JSON.parse(content)

    for (const entity of entities) {
      if (entity.nearbyAttractions?.length > 0) {
        const nearbyIds = entity.nearbyAttractions
          .map((h: string) => handleToId[h])
          .filter((id: number) => id !== undefined)

        if (nearbyIds.length > 0 && handleToId[entity.handle]) {
          try {
            await payload.update({
              collection: 'entities',
              id: handleToId[entity.handle],
              data: {
                nearbyAttractions: nearbyIds,
              },
            })
            logs.push(`  ✅ ${entity.title}: ${nearbyIds.length} relacionamentos`)
          } catch (err: any) {
            logs.push(`  ❌ ${entity.title}: ${err.message}`)
          }
        }
      }
    }
  }

  const result = { success: true, logs, count: Object.keys(handleToId).length }
  await fs.writeFile(path.join(process.cwd(), 'seed-result.json'), JSON.stringify(result, null, 2))
  console.log(`Seed concluído! ${result.count} entities criadas. Verifique seed-result.json`)
}

seed().catch((err) => {
  console.error('Erro fatal:', err)
  process.exit(1)
})
