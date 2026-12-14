// Adapter único para invocar o CLI `senescal` a partir dos workflows.
// Antes: cada workflow (senescal-task, implement-milestone-issues) re-declarava
// sua cópia de `runSenescal` + resolução do entrypoint global. Agora a lógica
// vive aqui — mudança de como o CLI é spawnado vira um único edit.
//
// Dependência do harness: usa o `sh` injetado pelo harness do Claude Code
// (mesma função que os workflows usam para spawnar processos). Este módulo é
// importado pelos workflows, que rodam DENTRO do harness — `sh` resolve pelo
// escopo global no momento da chamada.
//
// O CLI é invocado via `node` + entrypoint do pacote GLOBAL (npm i -g
// @senescal/cli), resolvido uma vez por `npm root -g`. Evita o shim
// `senescal.cmd` do Windows (que `spawn` sem shell não executa) e o caminho
// vendorizado que não existe mais. Spawnar `node` é portável.
import { safeJsonParse } from './parsers.mjs'

let SENESCAL_ENTRY = null // resolvido lazy, uma vez por execução

/**
 * Roda `senescal <...args> --json` e retorna o payload parseado.
 *
 * @param {string[]} args - argumentos do CLI (ex.: ['github', 'sync', 'push'])
 * @param {object} [opts]
 * @param {boolean} [opts.dryRun=false] - adiciona `--dry-run` (o CLI simula sem
 *   executar ações destrutivas). Default false (comportamento do
 *   implement-milestone-issues); o senescal-task passa o `dry_run` do args.
 * @returns {Promise<object>} payload JSON do CLI
 * @throws {Error} se o CLI retornar output não-JSON (warning no stdout, 503, etc.)
 */
export async function runSenescal(args, { dryRun = false } = {}) {
  const dryFlag = dryRun ? ['--dry-run'] : []
  if (!SENESCAL_ENTRY) {
    const globalRoot = String(await sh('npm', ['root', '-g'])).trim()
    SENESCAL_ENTRY = `${globalRoot}/@senescal/cli/bin/senescal.mjs`
  }
  const out = await sh('node', [SENESCAL_ENTRY, ...args, '--json', ...dryFlag])
  const parsed = safeJsonParse(out)
  if (!parsed) {
    throw new Error(`senescal retornou output não-JSON: ${String(out).slice(0, 200)}`)
  }
  return parsed
}
