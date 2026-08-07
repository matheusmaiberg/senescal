// Workflow: release-task
//
// Orquestra o pipeline de release (npm) com checkpoint humano antes do publish
// real. A primeira invocação (sem confirm) roda Ready + Plan (dry-run) e para;
// a segunda invocação com { confirm: true } executa o Publish de verdade.
//
// Canais: 'stable' (latest) ou 'pre' (rc/next). O comando CLI muda
// (release run publish vs release run pre), mas as flags são idênticas
// (--path, --target, --version, --skip-tests).
//
// Versão template (auto-contida — sem imports de lib/). Consumidores que
// instalarem via `prismanage setup run claude` recebem este arquivo standalone.

export const meta = {
  name: 'release-task',
  description: 'Orquestra um release (npm) com checkpoint humano antes do publish real: Ready → Plan → (confirm) → Publish → Report',
  phases: [
    { title: 'Ready', detail: 'release check ready — valida prontidão (git, tokens, manifesto)' },
    { title: 'Plan', detail: 'release run publish/pre --dry-run — calcula versão e preview do changelog' },
    { title: 'Publish', detail: 'SÓ com confirm:true — publica de verdade (testes, changelog, tag, npm, GitHub Release)' },
    { title: 'Report', detail: 'retorna tag/versão/URLs' },
  ],
}

// args = { channel?: 'stable'|'pre' (default 'stable'), path?: string (default '.'),
//          target?: string, version?: string, skipTests?: boolean, confirm?: boolean (default false) }
const channel = args?.channel === 'pre' ? 'pre' : 'stable'
const relPath = args?.path || '.'
const confirmed = args?.confirm === true
const target = args?.target
const version = args?.version
const skipTests = args?.skipTests === true

// ── helpers (inlined — template é auto-contida) ─────────────────────────────

let PRISMANAGE_ENTRY = null

function safeJsonParse(raw) {
  if (!raw) return null
  try {
    return JSON.parse(raw)
  } catch {
    return null
  }
}

function firstResult(payload) {
  return payload?.results?.[0] || payload
}

async function runPrismanage(args) {
  if (!PRISMANAGE_ENTRY) {
    const globalRoot = String(await sh('npm', ['root', '-g'])).trim()
    PRISMANAGE_ENTRY = `${globalRoot}/@prismanage/cli/bin/prismanage.mjs`
  }
  const out = await sh('node', [PRISMANAGE_ENTRY, ...args, '--json'])
  const parsed = safeJsonParse(out)
  if (!parsed) {
    throw new Error(`prismanage retornou output não-JSON: ${String(out).slice(0, 200)}`)
  }
  return parsed
}

function optionalFlags() {
  const flags = []
  if (target) flags.push('--target', target)
  if (version) flags.push('--version', version)
  return flags
}

// ── Phase 1: Ready ──────────────────────────────────────────────────────────

phase('Ready')

const readyArgs = ['release', 'check', 'ready', '--path', relPath, '--channel', channel, ...(target ? ['--target', target] : [])]
const readyResult = await runPrismanage(readyArgs)
const readyData = firstResult(readyResult)

if (!readyData?.ok) {
  return { status: 'not_ready', reason: 'ready_check_failed', details: readyData }
}

const suggestedVer = readyData.facts?.suggestedVersion ?? readyData.facts?.suggestedPreVersion
log(`Prontidão OK — versão sugerida: ${suggestedVer}`)

// ── Phase 2: Plan (sempre dry-run, mesmo se confirmed) ──────────────────────

phase('Plan')

const runCmd = channel === 'pre' ? 'pre' : 'publish'
const planArgs = ['release', 'run', runCmd, '--path', relPath, '--dry-run', ...optionalFlags()]
const planResult = await runPrismanage(planArgs)
const planData = firstResult(planResult)

if (!planData?.ok) {
  return { status: 'plan_failed', details: planData }
}

log(`Plano OK — ${planData.message ?? 'dry-run concluído'}`)

// ── Phase 3: Publish (SÓ com confirm:true) ──────────────────────────────────

if (!confirmed) {
  phase('Publish')
  log('Sem confirm:true — parando no plano. Revise e re-invoque com { confirm: true } para publicar de verdade.')
  return {
    status: 'awaiting_confirmation',
    channel,
    plan: planData,
    ready: readyData,
    next_steps: `Reinvoque este workflow com args.confirm=true para publicar de verdade (canal ${channel}).`,
  }
}

phase('Publish')
log(`Publicando de verdade (canal ${channel})...`)

const publishArgs = [
  'release', 'run', runCmd, '--path', relPath,
  ...optionalFlags(),
  ...(skipTests ? ['--skip-tests'] : []),
]
const publishResult = await runPrismanage(publishArgs)
const publishData = firstResult(publishResult)

if (!publishData?.ok) {
  return { status: 'publish_failed', details: publishData }
}

// ── Phase 4: Report ─────────────────────────────────────────────────────────

phase('Report')

const publishedVer = publishData.tag ?? publishData.version
log(`Release publicado: ${publishedVer}`)

return {
  status: 'published',
  channel,
  tag: publishData.tag,
  version: publishData.version,
  details: publishData.details,
  next_command: publishData.next_command,
}
