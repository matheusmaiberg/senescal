#!/usr/bin/env node
/**
 * Script post-build para limpar arquivos desnecessários do bundle OpenNext
 * antes do deploy para Cloudflare Workers.
 */

import fs from 'fs'
import path from 'path'
import { fileURLToPath } from 'url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const serverFunctionsDir = path.resolve(__dirname, '../../backend/.open-next/server-functions/default')

if (!fs.existsSync(serverFunctionsDir)) {
  console.error('❌ Diretório .open-next/server-functions/default não encontrado')
  console.error('   Rode opennextjs-cloudflare build primeiro')
  process.exit(1)
}

const nodeModulesDir = path.join(serverFunctionsDir, 'node_modules')
if (!fs.existsSync(nodeModulesDir)) {
  console.error('❌ node_modules não encontrado no bundle')
  process.exit(1)
}

let totalRemoved = 0
let filesRemoved = 0

function removeFile(filePath) {
  const stats = fs.statSync(filePath)
  totalRemoved += stats.size
  filesRemoved++
  fs.unlinkSync(filePath)
}

function walkDir(dir, callback) {
  const entries = fs.readdirSync(dir, { withFileTypes: true })
  for (const entry of entries) {
    const fullPath = path.join(dir, entry.name)
    if (entry.isDirectory()) {
      walkDir(fullPath, callback)
    } else {
      callback(fullPath)
    }
  }
}

function removeEmptyDirs(dir) {
  const entries = fs.readdirSync(dir, { withFileTypes: true })
  for (const entry of entries) {
    const fullPath = path.join(dir, entry.name)
    if (entry.isDirectory()) {
      removeEmptyDirs(fullPath)
      try {
        fs.rmdirSync(fullPath)
      } catch {
        // diretório não está vazio, ignora
      }
    }
  }
}

console.log('🔧 Limpando bundle OpenNext...\n')

// 1. Remover arquivos de desenvolvimento
console.log('1. Removendo *.development.js...')
walkDir(nodeModulesDir, (filePath) => {
  if (filePath.endsWith('.development.js') || filePath.endsWith('.development.mjs')) {
    removeFile(filePath)
  }
})

// 2. Remover source maps
console.log('2. Removendo source maps (*.map)...')
walkDir(nodeModulesDir, (filePath) => {
  if (filePath.endsWith('.map')) {
    removeFile(filePath)
  }
})

// 3. Remover arquivos de teste
console.log('3. Removendo arquivos de teste...')
walkDir(nodeModulesDir, (filePath) => {
  const basename = path.basename(filePath)
  if (
    basename.endsWith('.test.js') ||
    basename.endsWith('.test.ts') ||
    basename.endsWith('.spec.js') ||
    basename.endsWith('.spec.ts') ||
    basename.endsWith('__tests__') ||
    filePath.includes('/test/') ||
    filePath.includes('/tests/') ||
    filePath.includes('/__tests__/')
  ) {
    if (fs.existsSync(filePath) && fs.statSync(filePath).isFile()) {
      removeFile(filePath)
    }
  }
})

// 4. Remover sass.dart.js (compilador SASS completo - não usamos em runtime)
console.log('4. Removendo sass.dart.js...')
walkDir(nodeModulesDir, (filePath) => {
  if (filePath.endsWith('sass.dart.js')) {
    removeFile(filePath)
  }
})

// 5. Remover capsize-font-metrics.json (muito grande, não essencial)
console.log('5. Removendo capsize-font-metrics.json...')
walkDir(nodeModulesDir, (filePath) => {
  if (filePath.endsWith('capsize-font-metrics.json')) {
    removeFile(filePath)
  }
})

// 6. Remover font-data.json do @next/font (430KB, não essencial em runtime)
console.log('6. Removendo font-data.json...')
walkDir(nodeModulesDir, (filePath) => {
  if (filePath.endsWith('font-data.json') && filePath.includes('@next/font')) {
    removeFile(filePath)
  }
})

// 7. Remover font files binários (.ttf.bin) — WASM NÃO pode ser removido (Next.js depende deles)
console.log('7. Removendo font files binários...')
walkDir(nodeModulesDir, (filePath) => {
  if (
    filePath.endsWith('.ttf.bin') ||
    filePath.endsWith('.otf.bin')
  ) {
    removeFile(filePath)
  }
})

// 8. Remover arquivos de documentação, types, configs e outros não-essenciais
console.log('8. Removendo docs, types, configs e outros...')
walkDir(nodeModulesDir, (filePath) => {
  const basename = path.basename(filePath).toLowerCase()
  const ext = path.extname(filePath).toLowerCase()
  if (
    basename === 'readme.md' ||
    basename === 'changelog.md' ||
    basename === 'license' ||
    basename === 'license.md' ||
    basename === 'authors' ||
    basename === 'contributors' ||
    basename === '.editorconfig' ||
    basename === '.eslintrc' ||
    basename === '.prettierrc' ||
    basename === 'package.json' ||
    basename === 'tsconfig.json' ||
    basename === 'rollup.config.js' ||
    basename === 'webpack.config.js' ||
    ext === '.d.ts' ||
    ext === '.d.mts' ||
    ext === '.d.cts' ||
    ext === '.css' ||
    ext === '.scss' ||
    ext === '.less' ||
    ext === '.md' ||
    ext === '.txt' ||
    ext === '.yaml' ||
    ext === '.yml' ||
    ext === '.html' ||
    ext === '.flow' ||
    ext === '.coffee'
  ) {
    removeFile(filePath)
  }
})

// 9. Remover diretórios de docs, examples, benchmarks
console.log('9. Removendo diretórios de docs/examples/benchmarks...')
const dirsToRemove = ['docs', 'doc', 'documentation', 'examples', 'example', 'benchmark', 'benchmarks', 'test', 'tests', '__tests__', 'demo', 'demos', 'website', 'site']
walkDir(nodeModulesDir, (filePath) => {
  const parts = filePath.split(path.sep)
  for (const part of parts) {
    if (dirsToRemove.includes(part.toLowerCase())) {
      if (fs.existsSync(filePath) && fs.statSync(filePath).isFile()) {
        removeFile(filePath)
      }
      break
    }
  }
})

// 8. Remover diretórios vazios
console.log('8. Removendo diretórios vazios...')
removeEmptyDirs(nodeModulesDir)

// Resumo
console.log('\n========================================')
console.log('✅ Bundle limpo!')
console.log(`   Arquivos removidos: ${filesRemoved}`)
console.log(`   Espaço liberado: ${(totalRemoved / 1024 / 1024).toFixed(2)} MB`)

// Tamanho final
const { execSync } = await import('child_process')
const totalSize = execSync(`du -sh ${path.resolve(__dirname, '../../backend/.open-next/')}`, { encoding: 'utf-8' }).trim()
console.log(`   Tamanho final .open-next/: ${totalSize}`)
console.log('========================================')
