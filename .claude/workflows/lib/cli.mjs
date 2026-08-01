// Adapter único para invocar o CLI `prismanage` a partir dos workflows.
// Antes: cada workflow (prismanage-task, implement-milestone-issues) re-declarava
// sua cópia de `runPrismanage` + resolução do entrypoint global. Agora a lógica
// vive aqui — mudança de como o CLI é spawnado vira um único edit.
//
// Dependência do harness: usa o `sh` injetado pelo harness do Claude Code
// (mesma função que os workflows usam para spawnar processos). Este módulo é
// importado pelos workflows, que rodam DENTRO do harness — `sh` resolve pelo
// escopo global no momento da chamada.
//
// O CLI é invocado via `node` + entrypoint do pacote GLOBAL (npm i -g
// @prismanage/cli), resolvido uma vez por `npm root -g`. Evita o shim
// `prismanage.cmd` do Windows (que `spawn` sem shell não executa) e o caminho
// vendorizado que não existe mais. Spawnar `node` é portável.
import { safeJsonParse } from './parsers.mjs'

let PRISMANAGE_ENTRY = null // resolvido lazy, uma vez por execução

/**
 * Roda `prismanage <...args> --json` e retorna o payload parseado.
 *
 * @param {string[]} args - argumentos do CLI (ex.: ['github', 'sync', 'push'])
 * @param {object} [opts]
 * @param {boolean} [opts.dryRun=false] - adiciona `--dry-run` (o CLI simula sem
 *   executar ações destrutivas). Default false (comportamento do
 *   implement-milestone-issues); o prismanage-task passa o `dry_run` do args.
 * @returns {Promise<object>} payload JSON do CLI
 * @throws {Error} se o CLI retornar output não-JSON (warning no stdout, 503, etc.)
 */
export async function runPrismanage(args, { dryRun = false } = {}) {
  const dryFlag = dryRun ? ['--dry-run'] : []
  if (!PRISMANAGE_ENTRY) {
    const globalRoot = String(await sh('npm', ['root', '-g'])).trim()
    PRISMANAGE_ENTRY = `${globalRoot}/@prismanage/cli/bin/prismanage.mjs`
  }
  const out = await sh('node', [PRISMANAGE_ENTRY, ...args, '--json', ...dryFlag])
  const parsed = safeJsonParse(out)
  if (!parsed) {
    throw new Error(`prismanage retornou output não-JSON: ${String(out).slice(0, 200)}`)
  }
  return parsed
}
