// Helper de snapshot — primeiro run cria o snapshot em
// __tests__/__snapshots__/<name>.txt; runs subsequentes comparam.
// Zero regressão: qualquer mudança no render (inclusive whitespace) faz o
// teste falhar — pra atualizar, apague o snapshot e re-rode.
//
// Motivo de não usar uma lib externa: o snapshot é byte-a-byte (não JSON
// com campos esparsos), e o comportamento é trivial. Adicionar uma
// dependência só pra isso seria overkill.
import { readFile, writeFile, mkdir } from 'node:fs/promises'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = dirname(fileURLToPath(import.meta.url))
const SNAPSHOTS_DIR = join(__dirname, '..', '__snapshots__')

/**
 * Compara `actual` com o snapshot salvo em `__snapshots__/<name>.txt`.
 * Se o snapshot NÃO existe (primeiro run), cria e retorna `{ created: true }`.
 * Se existe e bate, retorna `{ match: true }`.
 * Se existe e diverge, retorna `{ match: false, expected, actual }`.
 */
export async function matchSnapshot(name, actual) {
  if (typeof actual !== 'string') {
    throw new TypeError(`matchSnapshot: actual deve ser string (${name})`)
  }
  const file = join(SNAPSHOTS_DIR, `${name}.txt`)
  let expected
  try {
    expected = await readFile(file, 'utf8')
  } catch (err) {
    if (err.code === 'ENOENT') {
      await mkdir(SNAPSHOTS_DIR, { recursive: true })
      await writeFile(file, actual)
      return { created: true, file }
    }
    throw err
  }
  if (actual !== expected) {
    return { match: false, expected, actual, file }
  }
  return { match: true, expected, actual, file }
}
