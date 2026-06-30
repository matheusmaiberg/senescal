/**
 * Gera app/public/acervo-manifest.json — a lista das imagens do acervo, pra o
 * painel do dono poder ESCOLHER fotos do repositório (além de subir do computador).
 *
 * Rodar: npx tsx scripts/gen-acervo-manifest.ts
 * Re-rode quando adicionar/remover imagens em app/public/acervo/.
 */
import { readdir, writeFile, stat } from 'fs/promises'
import path from 'path'
import { fileURLToPath } from 'url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const ROOT = path.join(__dirname, '..')
const ACERVO_DIR = path.join(ROOT, 'app', 'public', 'acervo')
const OUT = path.join(ROOT, 'app', 'public', 'acervo-manifest.json')
const EXT = new Set(['.jpg', '.jpeg', '.png', '.webp', '.avif'])

interface Item {
  src: string // /acervo/<caminho> — URL servida
  category: string // pasta de 1º nível (ex.: pousada-externo)
  name: string
}

async function walk(dir: string): Promise<string[]> {
  const out: string[] = []
  let entries: string[]
  try {
    entries = await readdir(dir)
  } catch {
    return out
  }
  for (const entry of entries) {
    if (entry.startsWith('.')) continue
    const full = path.join(dir, entry)
    const s = await stat(full)
    if (s.isDirectory()) out.push(...(await walk(full)))
    else if (EXT.has(path.extname(entry).toLowerCase())) out.push(full)
  }
  return out
}

async function main() {
  const files = await walk(ACERVO_DIR)
  const items: Item[] = files
    .map((full) => {
      const rel = path.relative(ACERVO_DIR, full).split(path.sep).join('/')
      const category = rel.includes('/') ? rel.split('/')[0] : 'raiz'
      return { src: `/acervo/${rel}`, category, name: path.basename(rel) }
    })
    .sort((a, b) => a.category.localeCompare(b.category) || a.src.localeCompare(b.src))

  await writeFile(OUT, JSON.stringify({ count: items.length, items }, null, 0), 'utf-8')

  const byCat = items.reduce<Record<string, number>>((acc, i) => {
    acc[i.category] = (acc[i.category] ?? 0) + 1
    return acc
  }, {})
  console.log(`\n🖼️  acervo-manifest.json gerado: ${items.length} imagens`)
  for (const [cat, n] of Object.entries(byCat).sort()) console.log(`   ${cat.padEnd(24)} ${n}`)
  console.log(`\n→ ${path.relative(ROOT, OUT)}\n`)
}

main().catch((e) => { console.error('❌', e); process.exit(1) })
