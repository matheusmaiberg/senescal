// Syntax check dos módulos da lib/. Workflows .mjs NÃO entram aqui — eles
// usam top-level `return` porque rodam DENTRO do harness do Claude Code (que
// envolve o script em uma função). `node --check` não aceita top-level
// return em ESM (é SyntaxError), então não dá pra validar workflows isoladamente.
// Se um workflow tiver erro de sintaxe, o próprio harness acusa quando o
// usuário tentar rodar.
//
// A lib/ é puro ESM sem dependência do harness — syntax check via
// `node --check` funciona e pega qualquer erro de parse ANTES de rodar
// os testes (que dariam erros mais obscuros de import).
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readdir } from 'node:fs/promises'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'

const execFileP = promisify(execFile)
const __dirname = dirname(fileURLToPath(import.meta.url))
const libDir = join(__dirname, '..', 'lib')

test('todos os .mjs de lib/ parseiam sem erro de sintaxe', async () => {
  let files
  try {
    files = (await readdir(libDir)).filter(f => f.endsWith('.mjs'))
  } catch (err) {
    if (err.code === 'ENOENT') {
      assert.fail('lib/ não existe — crie antes de rodar os testes')
    }
    throw err
  }
  assert.ok(files.length >= 3, `esperava 3+ arquivos em lib/, achei ${files.length}`)

  const failures = []
  for (const file of files) {
    try {
      await execFileP('node', ['--check', join(libDir, file)])
    } catch (err) {
      failures.push({ file, stderr: err.stderr || err.message })
    }
  }
  assert.strictEqual(
    failures.length, 0,
    `${failures.length} arquivos de lib/ com erro de sintaxe:\n` +
    failures.map(f => `  ${f.file}: ${f.stderr}`).join('\n')
  )
})
