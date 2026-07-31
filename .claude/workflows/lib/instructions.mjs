// Loader de instructions .md — fonte única de prompts para os workflows.
// Cada instruction é um arquivo markdown com frontmatter próprio (formato
// key: value, não YAML completo — suficiente p/ os metadados que precisamos).
//
// Formato do .md:
//   ---
//   name: executor
//   version: 1
//   vars.required: task
//   vars.optional: context, issue, packetBlock
//   agents: github-implementor
//   isolation: worktree
//   ---
//   <corpo em markdown com placeholders {{var}}, {{#if}}, {{#each}}>
//
// Frontmatter:
//   - dotted keys (vars.required) → expandidos p/ objetos aninhados
//   - valores: string | number | boolean | array inline `[a, b, c]`
//   - comentários NO frontmatter: linhas começando com `#` são ignoradas
//   - arrays vazios: `[]` → []
//
// Validação:
//   - vars.required ausente/vazio → throw (caller passou vars errado)
//   - .md sem frontmatter válido → throw (arquivo mal-formado)
//   - placeholders no corpo que não correspondem a vars → NÃO são erro
//     (viram vazio; o teste de snapshot pega mudanças acidentais)
import { readFile } from 'node:fs/promises'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { renderTemplate } from './template.mjs'

const __dirname = dirname(fileURLToPath(import.meta.url))
export const INSTRUCTIONS_DIR = join(__dirname, '..', '..', 'instructions')

const instrCache = new Map()

/**
 * Lê e renderiza a instruction `name` com `vars`. Cache em memória.
 * Throw se o .md não existir ou se faltar vars.required.
 */
export async function loadInstruction(name, vars = {}) {
  if (!instrCache.has(name)) {
    const raw = await readFile(join(INSTRUCTIONS_DIR, `${name}.md`), 'utf8')
    instrCache.set(name, parseInstruction(raw, name))
  }
  const { meta, body } = instrCache.get(name)

  // Normaliza vars.required pra array — aceita tanto array quanto string
  // ("task" ou "task, context" ou ["task", "context"]). Motivo: frontmatter
  // em .md fica mais legível sem colchetes p/ listas curtas, e single-value
  // não precisa ser envolvido em array.
  const required = toArray(meta.vars?.required)
  for (const v of required) {
    const val = vars[v]
    if (val == null || val === '') {
      throw new Error(`instruction "${name}": variável obrigatória ausente: "${v}"`)
    }
  }

  return renderTemplate(body, vars)
}

/**
 * Retorna só o frontmatter (meta) de uma instruction. Útil p/ o workflow
 * decidir agentType/isolation sem renderizar o corpo.
 */
export async function getInstructionMeta(name) {
  if (!instrCache.has(name)) {
    const raw = await readFile(join(INSTRUCTIONS_DIR, `${name}.md`), 'utf8')
    instrCache.set(name, parseInstruction(raw, name))
  }
  return instrCache.get(name).meta
}

/**
 * Lista todas as instructions disponíveis (nomes sem .md). Útil p/
 * auto-descoberta em scripts.
 */
export async function listInstructions() {
  const { readdir } = await import('node:fs/promises')
  const files = await readdir(INSTRUCTIONS_DIR)
  return files.filter(f => f.endsWith('.md')).map(f => f.replace(/\.md$/, ''))
}

/**
 * Limpa o cache — exposto p/ testes que precisam recarregar.
 */
export function _clearCache() {
  instrCache.clear()
}

/**
 * Normaliza um valor pra array. Aceita:
 *   - null/undefined → []
 *   - string única ("task") → ["task"]
 *   - string com vírgula ("a, b") → ["a", "b"]
 *   - array → retorna como está
 * Usado p/ vars.required/optional no frontmatter, que podem ser escritos
 * de qualquer forma — o parser é tolerante, o runtime normaliza.
 */
function toArray(v) {
  if (v == null) return []
  if (Array.isArray(v)) return v
  if (typeof v === 'string') {
    const trimmed = v.trim()
    if (trimmed === '') return []
    return trimmed.includes(',')
      ? trimmed.split(',').map(s => s.trim()).filter(Boolean)
      : [trimmed]
  }
  return [v]
}

// ── parser ─────────────────────────────────────────────────────────────────

const FM_DELIM = /^---\s*$/m

/**
 * Parseia um .md de instruction. Retorna { meta, body }.
 * Throw se o frontmatter estiver mal-formado (sem delimiter).
 */
export function parseInstruction(raw, sourceName = '<anon>') {
  if (typeof raw !== 'string') {
    throw new TypeError(`parseInstruction: raw deve ser string (${sourceName})`)
  }
  const parts = raw.split(FM_DELIM)
  // Esperamos [ '', <frontmatter>, <body...> ] ou [ '', <frontmatter>, <body com `---` dentro> ]
  if (parts.length < 3 || parts[0].trim() !== '') {
    throw new Error(`instruction "${sourceName}": frontmatter inválido (espera --- no início)`)
  }
  const frontmatter = parts[1]
  // Se o body tiver `---` (ex.: <hr> em markdown), juntamos de volta
  const body = parts.slice(2).join('---\n').replace(/^\n/, '')

  const flat = {}
  for (const line of frontmatter.split('\n')) {
    const trimmed = line.trim()
    if (!trimmed || trimmed.startsWith('#')) continue
    const m = trimmed.match(/^([\w.]+)\s*:\s*(.+)$/)
    if (!m) {
      throw new Error(`instruction "${sourceName}": linha inválida no frontmatter: "${trimmed}"`)
    }
    flat[m[1]] = parseValue(m[2].trim(), sourceName)
  }

  // Expand dotted keys: `vars.required` → meta.vars.required
  const meta = {}
  for (const [key, value] of Object.entries(flat)) {
    const segments = key.split('.')
    let target = meta
    for (let i = 0; i < segments.length - 1; i++) {
      const seg = segments[i]
      if (target[seg] == null) target[seg] = {}
      else if (typeof target[seg] !== 'object' || Array.isArray(target[seg])) {
        throw new Error(
          `instruction "${sourceName}": conflito de tipo em "${seg}" (já definido como não-objeto)`
        )
      }
      target = target[seg]
    }
    target[segments[segments.length - 1]] = value
  }

  return { meta, body }
}

function parseValue(raw, sourceName) {
  if (raw === 'true') return true
  if (raw === 'false') return false
  if (raw === 'null') return null
  if (/^-?\d+$/.test(raw)) return parseInt(raw, 10)
  // Array explícito com colchetes: [a, b, c]
  if (raw.startsWith('[') && raw.endsWith(']')) {
    const inner = raw.slice(1, -1).trim()
    if (inner === '') return []
    return inner.split(',').map(s => s.trim()).filter(Boolean)
  }
  // Strings podem vir entre aspas (opcionais) — se vier, strip
  if ((raw.startsWith('"') && raw.endsWith('"')) ||
      (raw.startsWith("'") && raw.endsWith("'"))) {
    return raw.slice(1, -1)
  }
  // Array implícito: se o valor não quoted tem vírgula, é lista.
  // Convenção do frontmatter: strings com vírgula literal devem usar aspas
  // (ex.: description: "uma string, com vírgula"). Sem aspas, vírgula = lista.
  if (raw.includes(',')) {
    return raw.split(',').map(s => s.trim()).filter(Boolean)
  }
  return raw
}
