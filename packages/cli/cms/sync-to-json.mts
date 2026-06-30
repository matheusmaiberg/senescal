import dotenv from 'dotenv'
dotenv.config({ path: '.env.local' })

import { getPayload } from 'payload'
import fs from 'fs/promises'
import path from 'path'

// Dynamic import to ensure dotenv runs before config module evaluates
const config = (await import('../../backend/src/payload.config.ts')).default

const OUTPUT_DIR = path.join(process.cwd(), '..', '..', 'app', 'src', 'data', 'generated')

/** Extrai texto puro de um documento Lexical */
function extractTextFromLexical(node: any): string {
  if (!node) return ''
  if (typeof node === 'string') return node
  if (node.text) return node.text
  if (node.children) {
    return node.children.map((c: any) => extractTextFromLexical(c)).join('')
  }
  return ''
}

function lexicalToPlainText(lexical: any): string {
  if (!lexical || !lexical.root) return ''
  return extractTextFromLexical(lexical.root).trim()
}

/** Tenta parsear string JSON para array/objeto */
function tryParseJSON(value: unknown): unknown {
  if (typeof value !== 'string') return value
  try {
    return JSON.parse(value)
  } catch {
    return value
  }
}

/** Normaliza campo SEO do Payload para formato legado */
function normalizeSEO(seo: any): Record<string, unknown> {
  if (!seo) return {}
  const result: Record<string, unknown> = {}
  if (seo.metaTitle) result.metaTitle = seo.metaTitle
  if (seo.metaDescription) result.metaDescription = seo.metaDescription
  if (seo.keywords) {
    const parsed = tryParseJSON(seo.keywords)
    result.keywords = Array.isArray(parsed) ? parsed : seo.keywords
  }
  if (seo.canonical) result.canonical = seo.canonical
  if (seo.ogImage) result.ogImage = seo.ogImage
  return result
}

/** Converte entity do Payload para formato JSON legado (flat) */
function entityToLegacy(entity: any, imageFallback?: { image: string; gallery: string[] }): Record<string, unknown> {
  // Determina imagem: Payload → fallback → vazio
  const payloadImage = entity.image?.url || entity.image?.filename || ''
  const payloadGallery = (entity.gallery || []).map((g: any) => g.image?.url || g.image?.filename || '').filter(Boolean)

  const finalImage = payloadImage || imageFallback?.image || ''
  const finalGallery = payloadGallery.length > 0 ? payloadGallery : (imageFallback?.gallery || [])

  const result: Record<string, unknown> = {
    id: entity.id,
    handle: entity.handle,
    title: entity.title,
    subtitle: entity.subtitle,
    category: entity.category,
    status: entity.status || 'published',
    vilarejo: entity.vilarejo,
    vilarejoName: entity.vilarejoName,
    description: lexicalToPlainText(entity.description),
    highlights: (entity.highlights || []).map((h: any) => h.item),
    tips: (entity.tips || []).map((t: any) => t.item),
    nearbyAttractions: (entity.nearbyAttractions || []).map((r: any) =>
      typeof r === 'string' ? r : r.handle || r.id
    ),
    image: finalImage,
    gallery: finalGallery,
    seo: normalizeSEO(entity.seo),
    schemaOrg: tryParseJSON(entity.schemaOrg) || entity.schemaOrg || {},
  }

  if (entity.googlePlaceId) {
    result.googlePlaceId = entity.googlePlaceId
  }

  if (entity.geo?.latitude != null) {
    result.geo = entity.geo
  }

  // Desempacota specifics (campos específicos da categoria)
  if (entity.specifics && typeof entity.specifics === 'object') {
    for (const [key, value] of Object.entries(entity.specifics)) {
      if (value !== undefined && value !== null) {
        result[key] = value
      }
    }
  }

  // Garante que campos obrigatórios do frontend existam
  if (!result.image) result.image = ''
  if (!result.gallery) result.gallery = []

  return result
}

async function sync() {
  const payload = await getPayload({ config })
  console.log('🚀 Payload inicializado. Buscando entities...')

  // Lê JSONs originais para fallback de imagens
  const originalImages: Record<string, { image: string; gallery: string[] }> = {}
  try {
    const dataDir = path.join(process.cwd(), '..', '..', 'app', 'src', 'data')
    const files = await fs.readdir(dataDir)
    for (const file of files.filter((f) => f.endsWith('.json'))) {
      const content = await fs.readFile(path.join(dataDir, file), 'utf-8')
      const entities = JSON.parse(content)
      for (const e of entities) {
        if (e.handle) {
          originalImages[e.handle] = {
            image: e.image || '',
            gallery: e.gallery || [],
          }
        }
      }
    }
    console.log(`📸 ${Object.keys(originalImages).length} imagens originais carregadas para fallback`)
  } catch {
    console.log('⚠️ Não foi possível carregar imagens originais')
  }

  const allEntities = await payload.find({
    collection: 'entities',
    limit: 1000,
    depth: 1, // Resolve relations (image, nearbyAttractions)
  })

  console.log(`📦 ${allEntities.docs.length} entities encontradas`)

  // Agrupa por categoria
  const byCategory: Record<string, any[]> = {}
  for (const entity of allEntities.docs) {
    const fallback = originalImages[entity.handle]
    const legacy = entityToLegacy(entity, fallback)
    const cat = legacy.category as string
    if (!byCategory[cat]) byCategory[cat] = []
    byCategory[cat].push(legacy)
  }

  // Garante que o diretório existe
  await fs.mkdir(OUTPUT_DIR, { recursive: true })

  // Salva cada categoria
  for (const [category, docs] of Object.entries(byCategory)) {
    const pluralMap: Record<string, string> = {
      praia: 'praias',
      trilha: 'trilhas',
      atracao: 'atracoes',
      passeio: 'passeios',
      pousada: 'pousadas',
      restaurante: 'restaurantes',
      morro: 'morros',
      vila: 'vilas',
      ilha: 'ilhas',
      trapiche: 'trapiches',
    }
    const filename = pluralMap[category] || `${category}s`
    const filepath = path.join(OUTPUT_DIR, `${filename}.json`)
    await fs.writeFile(filepath, JSON.stringify(docs, null, 2))
    console.log(`  ✅ ${filename}.json (${docs.length} items)`)
  }

  // Salva índice
  const index = Object.entries(byCategory).map(([cat, docs]) => ({
    category: cat,
    count: docs.length,
    filename: `${cat}s.json`,
  }))
  await fs.writeFile(path.join(OUTPUT_DIR, '_index.json'), JSON.stringify(index, null, 2))

  console.log('\n✅ Sync concluído!')
  console.log(`📁 Output: ${OUTPUT_DIR}`)
}

sync().catch((err) => {
  console.error('❌ Erro no sync:', err)
  process.exit(1)
})
