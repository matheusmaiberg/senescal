#!/usr/bin/env node
/**
 * Pre-merge-commit hook — chama pre-merge-ide.mjs para detachar a worktree IDE
 * antes do merge, quando ela está com checkout na branch de integração (master).
 *
 * Fail-open (exit 0 sempre): best-effort; nunca bloqueia o merge.
 *
 * Padrão análogo ao post-merge.cjs (MFX-002): try/catch robusto + import()
 * dinâmico do módulo .mjs (CJS não faz require() de ESM).
 */
let path, pathToFileURL;
try {
  path = require('path');
  ({ pathToFileURL } = require('url'));
} catch {
  process.exit(0);
}

async function main() {
  let runIde;
  try {
    const modUrl = pathToFileURL(path.join(__dirname, 'pre-merge-ide.mjs')).href;
    const mod = await import(modUrl);
    runIde = mod.run;
  } catch {
    return; // best-effort: import falhou -> não age, merge segue intocado
  }
  if (typeof runIde !== 'function') return;
  try {
    runIde(process.cwd());
  } catch {
    // qualquer exceção do módulo -> fail-open
  }
}

main().catch(() => {}).finally(() => process.exit(0));
