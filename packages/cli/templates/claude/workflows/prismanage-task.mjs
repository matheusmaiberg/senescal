export const meta = {
  name: 'prismanage-task',
  description: 'Orquestra o ciclo completo de uma issue usando prismanage: start → implement → push → pr → review → done',
  phases: [
    { title: 'Start', detail: 'Inicia issue e branch via prismanage github sync start' },
    { title: 'Classify', detail: 'Escolhe o papel de implementor (roster) — no-op se só houver o papel legado único' },
    { title: 'Implement', detail: 'Agente implementador codifica e commita na branch' },
    { title: 'Push', detail: 'Push seguro via prismanage github sync push' },
    { title: 'PR', detail: 'Abre PR via prismanage github sync pr' },
    { title: 'Review', detail: 'Revisor valida e retorna verdict' },
    { title: 'Done', detail: 'Merge via prismanage github sync done (com confirmação humana)' },
  ],
}

// args = { task: string, context?: string, draft_title?: string, issue_number?: number, dry_run?: boolean }
//
// MODELO DE ISOLAMENTO: este workflow usa a via GitHub (github sync start faz
// checkout da branch no working dir PRINCIPAL) — pensada para UMA sessão por dir.
// Para trabalho PARALELO/multi-agente, prefira o workflow `agent-task` (executor
// em worktree isolada) ou rode `prismanage agent sync start <issue>` antes. A
// fase Implement abaixo faz um preflight (`agent guard here`) e ABORTA se detectar
// risco de colisão, em vez de atropelar outra sessão no mesmo HEAD.

// O CLI é invocado via `node` + entrypoint do pacote GLOBAL (npm i -g
// @prismanage/cli), resolvido uma vez por `npm root -g`. Evita o shim
// `prismanage.cmd` do Windows (que `spawn` sem shell não executa) e o
// caminho vendorizado que não existe mais. Spawnar `node` é portável.
let PRISMANAGE_ENTRY = null // resolvido lazy em runPrismanage()

const IMPL_SCHEMA = {
  type: 'object',
  required: ['ok', 'branch', 'commits', 'files_changed'],
  properties: {
    ok: { type: 'boolean' },
    branch: { type: 'string' },
    commits: { type: 'array', items: { type: 'string' } },
    files_changed: { type: 'array', items: { type: 'string' } },
    summary: { type: 'string' },
    message: { type: 'string' },
    // (removidos pr_number/pr_url: nunca lidos após o schema — o prompt do
    // Implement diz explicitamente "NÃO faça push nem abra PR", então esses
    // campos convidavam o modelo a pensar em produzir dados de PR que
    // contradiziam a própria instrução. O PR é aberto na Fase 4, pelo
    // orquestrador, via prismanage github sync pr.)
  },
}

const REVIEW_SCHEMA = {
  type: 'object',
  required: ['verdict', 'bugs', 'summary'],
  properties: {
    verdict: { type: 'string', enum: ['approve', 'needs_fixes', 'reject'] },
    bugs: {
      type: 'array',
      items: {
        type: 'object',
        required: ['file', 'description', 'severity'],
        properties: {
          file: { type: 'string' },
          line: { type: 'number' },
          description: { type: 'string' },
          severity: { type: 'string', enum: ['error', 'warn', 'info'] },
          fix: { type: 'string' },
        },
      },
    },
    summary: { type: 'string' },
    message: { type: 'string' },
  },
}

const task = args?.task || ''
const context = args?.context || ''
const draftTitle = args?.draft_title || ''
const dryRun = args?.dry_run === true

if (!task && !draftTitle) {
  throw new Error('args.task ou args.draft_title é obrigatório')
}

// ── helpers ──────────────────────────────────────────────────────────────────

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

// Os plugins github sync start/pr expõem campos estruturados de topo
// (issue_number, branch, pr_number, pr_url), preservados pelo runner. Lemos
// esses campos primeiro; o parsing por regex de message/details é só fallback
// para compatibilidade com versões antigas do CLI.

function readIssueNumber(data) {
  if (Number.isFinite(data?.issue_number)) return Number(data.issue_number)
  const m = String(data?.message || '').match(/#(\d+)/)
  return m ? Number(m[1]) : null
}

function readBranch(data) {
  if (data?.branch) return String(data.branch)
  const m = String(data?.message || '').match(/branch\s+(\S+)/i)
  return m ? m[1] : null
}

function readPrNumber(data) {
  if (Number.isFinite(data?.pr_number)) return Number(data.pr_number)
  const line = Array.isArray(data?.details)
    ? data.details.find(d => /PR:\s*https?:\/\/\S+\/pull\/\d+/.test(String(d)))
    : null
  const m = line && line.match(/\/pull\/(\d+)/)
  return m ? Number(m[1]) : null
}

async function runPrismanage(args) {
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

// ── Phase 1: Start ───────────────────────────────────────────────────────────

phase('Start')
log('Iniciando task via prismanage...')

let issueNumber = null
let branch = null
let issueTitle = ''

if (draftTitle) {
  const startResult = await runPrismanage(['github', 'sync', 'start', draftTitle])
  const startData = firstResult(startResult)

  if (!startData?.ok) {
    return { status: 'failed', reason: 'start_failed', details: startResult }
  }

  issueNumber = readIssueNumber(startData)
  branch = readBranch(startData)
  issueTitle = draftTitle

  if (!issueNumber || !branch) {
    return {
      status: 'failed',
      reason: 'start_parse_failed',
      message: `Não foi possível extrair issue/branch do retorno do start: ${startData.message}`,
      details: startData.details,
    }
  }
} else {
  issueNumber = args?.issue_number
  branch = args?.branch
  issueTitle = task

  if (!issueNumber || !branch) {
    return {
      status: 'failed',
      reason: 'missing_args',
      message: 'Sem draft_title, é obrigatório passar issue_number e branch',
    }
  }
}

log(`Issue #${issueNumber} — branch: ${branch}`)

if (dryRun) {
  log('[dry-run] Nenhuma ação destrutiva será executada além do start')
}

// ── Phase 1.5: Classify ──────────────────────────────────────────────────────
//
// Descobre DINAMICAMENTE quais papéis de implementor existem via
// `agent check roster --role-group implementor` — sem hardcodar quantidade
// nem nomes aqui. Sem agents.personas configurado (ou com só 1 papel), roster
// retorna 0/1 item: cai no papel legado único, ZERO chamada extra de agent()
// — comportamento idêntico ao anterior a esta fase existir.

phase('Classify')

let implementorRole = 'implementor' // fallback legado
let personaPreamble = 'Você é o github-implementor.' // literal de sempre, sem persona

const rosterResult = await runPrismanage(['agent', 'check', 'roster', '--role-group', 'implementor'])
const implementorRoles = firstResult(rosterResult)?.roster ?? []

if (implementorRoles.length === 1) {
  implementorRole = implementorRoles[0].role
} else if (implementorRoles.length > 1) {
  log(`Classificando issue entre ${implementorRoles.length} papéis de implementor...`)
  const CLASSIFY_SCHEMA = {
    type: 'object',
    required: ['role'],
    properties: { role: { type: 'string', enum: implementorRoles.map(r => r.role) } },
  }
  const classification = await agent(
    `Classifique a issue abaixo em UM destes papéis: ${implementorRoles.map(r => r.role).join(', ')}.
Título: ${issueTitle}
Contexto: ${context}
Responda só com o "role" mais adequado ao TIPO de trabalho que a issue pede.`,
    { schema: CLASSIFY_SCHEMA, label: 'classifier', phase: 'Classify' },
  )
  implementorRole = classification?.role ?? implementorRoles[0].role
}

log(`Papel de implementor: ${implementorRole}`)

const personaResult = await runPrismanage(['agent', 'check', 'persona', implementorRole])
const personaData = firstResult(personaResult)

// Qual subagente `.md` carregar na fase Implement — campo de topo do check
// persona (claudeAgent do papel/roster), não `persona.claude_agent`. Fallback
// para o papel legado único quando não resolvido.
const claudeAgentType = personaData?.claude_agent || 'github-implementor'

if (personaData?.has_persona) {
  const persona = personaData.persona
  // Guarda: persona sem email (config futura incompleta) não pode gerar
  // `user.email="null"` no commit — omite o `-c user.email` quando falsy.
  const identity = persona.email
    ? `git -c user.name="${persona.name}" -c user.email="${persona.email}"`
    : `git -c user.name="${persona.name}"`
  personaPreamble = `Você é ${persona.name}${persona.title ? `, ${persona.title}` : ''}.${persona.voice ? ` Voz: ${persona.voice}.` : ''}
Ao commitar, identifique-se como esta persona (sem tocar a config global do git):
  ${identity} commit -m "tipo(escopo): descrição breve"`
}

// ── Phase 2: Implement ───────────────────────────────────────────────────────

phase('Implement')
log(`Delegando implementação para ${implementorRole}...`)

const impl = await agent(
  `${personaPreamble}

Missão: ${task}
Contexto: ${context}
Issue: #${issueNumber}
Branch já criada: ${branch}

CONTEXTO DA ISSUE (carregue PRIMEIRO — complementa a missão acima, montado
FORA da janela do orquestrador):
  prismanage github check packet ${issueNumber} --role implementor
Esse recorte por papel = body-playbook + spec + reviews + journal (útil mesmo
quando a issue nasceu de um draft agora mesmo — a Missão/Contexto acima cobre
o que o orquestrador sabe, o packet cobre o que já está registrado na issue).
Fallback se o comando degradar (sem auth/rede, seções marcadas [missing]):
  gh issue view ${issueNumber} --json state,body

Siga seu checklist com estas regras adicionais:
1. PREFLIGHT de isolamento (antes de QUALQUER git): rode \`prismanage agent guard here\`.
   Se ele acusar risco de colisão (você está no working dir PRINCIPAL compartilhado),
   PARE — retorne ok=false com um summary explicando que há risco de colisão
   multi-sessão e que esta issue precisa rodar isolada (uma sessão por working dir).
   NÃO force checkout nem commit: dois HEADs no mesmo dir embaralham os commits
   (foi o que aconteceu no #47). Deixe o orquestrador serializar/isolar.
2. Faça checkout da branch ${branch} (não recrie; ela já existe).
3. Implemente a mudança mínima necessária.
4. Valide (tsc, testes, prismanage check pr-issues).
5. Commite com arquivos específicos.
6. NÃO faça push nem abra PR — o orquestrador fará isso.
7. Retorne ok=true com branch, commits, files_changed e, se possível, um resumo.

NUNCA use git push, gh pr create ou prismanage done.`,
  { agentType: claudeAgentType, schema: IMPL_SCHEMA, label: implementorRole, phase: 'Implement' },
)

if (!impl || !impl.ok) {
  return { status: 'failed', reason: 'implement_failed', issue_number: issueNumber, branch, details: impl }
}

log(`Implementação concluída — ${impl.commits.length} commit(s)`)
log(`Arquivos: ${impl.files_changed.join(', ')}`)

// Estado do pipeline anda junto com o trabalho (CLAUDE.md: "ao terminar:
// sync state N review --actor implementor"). Best-effort — uma falha aqui
// (ex.: rede) não deve derrubar o resto do ciclo, só fica registrada no log.
const stateResult = await runPrismanage([
  'github', 'sync', 'state', String(issueNumber), 'review',
  '--note', `implementação concluída — ${impl.commits.length} commit(s)`,
  '--actor', 'implementor',
])
if (!firstResult(stateResult)?.ok) {
  log(`AVISO: não foi possível marcar pipeline:review na #${issueNumber} (best-effort, prosseguindo)`)
}

// ── Phase 3: Push ────────────────────────────────────────────────────────────

phase('Push')
log('Push via prismanage...')

const pushResult = await runPrismanage(['github', 'sync', 'push'])
const pushData = firstResult(pushResult)

if (!pushData?.ok) {
  return { status: 'failed', reason: 'push_failed', issue_number: issueNumber, branch, details: pushResult }
}

log('Push ok')

// ── Phase 4: PR ──────────────────────────────────────────────────────────────

phase('PR')
log('Abrindo PR via prismanage...')

const prResult = await runPrismanage(['github', 'sync', 'pr', issueTitle])
const prData = firstResult(prResult)

if (!prData?.ok) {
  return { status: 'failed', reason: 'pr_failed', issue_number: issueNumber, branch, details: prResult }
}

const prNumber = readPrNumber(prData)
if (!prNumber) {
  return { status: 'failed', reason: 'pr_number_not_found', issue_number: issueNumber, branch, details: prResult }
}

log(`PR #${prNumber} aberto`)

// ── Phase 5: Review ──────────────────────────────────────────────────────────

phase('Review')
log('Delegando revisão para pr-reviewer...')

const review = await agent(
  `Revise o PR abaixo.

pr_number: ${prNumber}
branch: ${branch}
issue_number: ${issueNumber}

NÃO chame prismanage done e NÃO mergeie. Siga seu workflow completo (Passos 1-5
do seu system prompt) — incluindo publicar o review como comentário assinado na
issue #${issueNumber} (\`prismanage github sync review ${issueNumber} --verdict <v> --cycle 1 --body-file review-c1.md\`)
e atualizar o estado dela (\`prismanage github sync state ${issueNumber} <próximo-estado> --actor pr-reviewer\`).
NÃO pare em só retornar o verdict — isso é o Passo 5 do seu papel, não um extra.

Ao orquestrador, retorne apenas:
- verdict: approve | needs_fixes | reject
- bugs: lista de problemas reais (error/warn/info)
- summary: resumo de 2 frases`,
  { agentType: 'pr-reviewer', schema: REVIEW_SCHEMA, label: 'reviewer', phase: 'Review' },
)

if (!review) {
  return { status: 'failed', reason: 'review_failed', issue_number: issueNumber, branch, pr_number: prNumber }
}

const errorCount = review.bugs?.filter(b => b.severity === 'error').length ?? 0
log(`Revisão: ${review.verdict} — ${errorCount} erro(s)`)

if (review.verdict === 'reject') {
  return { status: 'rejected', issue_number: issueNumber, branch, pr_number: prNumber, review }
}

if (review.verdict === 'needs_fixes') {
  return { status: 'needs_fixes', issue_number: issueNumber, branch, pr_number: prNumber, review }
}

// ── Phase 6: Done ────────────────────────────────────────────────────────────

phase('Done')

if (dryRun) {
  log('[dry-run] Pularia prismanage github sync done')
  return {
    status: 'done',
    issue_number: issueNumber,
    branch,
    pr_number: prNumber,
    merged: false,
    dry_run: true,
    review,
  }
}

log('Finalizando via prismanage github sync done...')

const doneResult = await runPrismanage(['github', 'sync', 'done', issueTitle])
const doneData = firstResult(doneResult)

if (!doneData?.ok) {
  return { status: 'failed', reason: 'done_failed', issue_number: issueNumber, branch, pr_number: prNumber, details: doneResult }
}

log('Merge concluído')

return {
  status: 'done',
  issue_number: issueNumber,
  branch,
  pr_number: prNumber,
  merged: true,
  review,
}
