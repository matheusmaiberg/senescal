// Schemas, prompts e helpers vêm da lib compartilhada (fonte única — milestone
// #29). Nada de schema/prompt inline neste workflow.
import { DISCOVERY_SCHEMA, REVIEW_SCHEMA, IMPL_SCHEMA, extendSchema, classifySchema } from './lib/schemas.mjs'
import { loadInstruction, getInstructionMeta } from './lib/instructions.mjs'
import { runPrismanage } from './lib/cli.mjs'
import { firstResult } from './lib/parsers.mjs'
import { packetBlock } from './lib/packet.mjs'

// Variação do IMPL_SCHEMA com `issue_number` obrigatório — este workflow usa o
// número ecoado pelo implementor como checagem de sanidade contra cross-talk
// entre issues da série (ver uso abaixo). O prismanage-task usa o canônico
// (issue_number opcional). extendSchema compõe sobre o canônico sem duplicar.
const IMPL_SCHEMA_STRICT = extendSchema(IMPL_SCHEMA, { required: ['issue_number'] })

export const meta = {
  name: 'implement-milestone-issues',
  description: 'Descobre issues abertas do milestone ativo, isola o pipeline INTEIRO numa worktree dedicada (agent sync start milestone-<N>) e implementa cada uma em série: github-implementor implementa, pr-reviewer revisa, com loop de fix',
  phases: [
    { title: 'Discover', detail: 'Busca milestone ativo + issues abertas (read-only, dir compartilhado)' },
    { title: 'Isolate', detail: 'Isola o pipeline inteiro numa worktree dedicada — 1 escritor por dir (CLAUDE.md)' },
    { title: 'Classify', detail: 'Escolhe o papel de implementor por issue (roster) — no-op se só houver o papel legado único' },
    { title: 'Implement', detail: 'github-implementor — uma issue por vez, em série, na worktree isolada' },
    { title: 'Review', detail: 'pr-reviewer — verdict + até 2 ciclos de fix' },
  ],
}

// args = { milestone_number?: number }
//
// Pipeline de papéis: o spec-planner planeja (fora deste workflow) → o
// github-implementor implementa → o pr-reviewer revisa. Cada papel herda o
// modelo da sessão (sem pin). Execução em SÉRIE: os implementadores compartilham
// UMA worktree isolada (não o dir principal, não uma worktree por issue —
// per-agente-worktree quebraria a cadeia de dependência entre sub-issues,
// ver CLAUDE.md "Cadeia de issues dependentes"); sub-issues de uma fase
// costumam ser encadeadas por dependência (Depende de: #N).

const REPO = 'matheusmaiberg/prismanage.ai'
const MAX_FIX_CYCLES = 2

// WORKDIR: raiz do worktree PRINCIPAL do repo, resolvida em RUNTIME — usada só
// pela fase Discover (read-only: gh/prismanage check, nenhuma escrita). A
// fase Isolate troca WORKDIR para a worktree dedicada do milestone antes de
// qualquer implementação/commit (ver Phase 1.5 abaixo). `let` porque é
// reatribuída ali.
const worktreePorcelain = String(await sh('git', ['worktree', 'list', '--porcelain'])).trim()
let WORKDIR = (worktreePorcelain.split('\n').find(line => line.startsWith('worktree ')) ?? '').replace(/^worktree\s+/, '')

// ── helpers ──────────────────────────────────────────────────────────────────
// runPrismanage → ./lib/cli.mjs (adapter único do CLI; aqui sem dry-run).
// firstResult → ./lib/parsers.mjs.
// DISCOVERY_SCHEMA / REVIEW_SCHEMA → ./lib/schemas.mjs (fonte única).
// IMPL_SCHEMA_STRICT (acima) = extendSchema(IMPL_SCHEMA, issue_number required).

// ── Phase 1: Discover ────────────────────────────────────────────────────────

phase('Discover')
log('Buscando milestone ativo e issues abertas…')

// A ORDEM vem do CLI (determinística) — o agente só executa comandos e junta os dados.
const discovery = await agent(
  await loadInstruction('discover-milestone', {
    repo: REPO,
    milestoneNumber: args?.milestone_number,
  }),
  { schema: DISCOVERY_SCHEMA, label: 'discovery', phase: 'Discover' },
)

if (!discovery) {
  log('Discovery falhou ou foi cancelado')
  return { status: 'failed', reason: 'discovery_failed' }
}

if (discovery.issues.length === 0) {
  log(`Milestone #${discovery.milestone_number} não tem issues abertas — nada a implementar`)
  return { status: 'no_issues', milestone_number: discovery.milestone_number, milestone_title: discovery.milestone_title }
}

log(`Milestone #${discovery.milestone_number} "${discovery.milestone_title}" — ${discovery.issues.length} issue(s), em série`)
log(`Ordem: ${discovery.issues.map(i => `#${i.number}`).join(' → ')}`)

// ── Phase 1.5: Isolate (isola o pipeline INTEIRO numa worktree dedicada) ────
//
// CLAUDE.md: "Cadeia de issues dependentes (milestone; Depende de: #N) →
// isole o pipeline INTEIRO numa worktree dedicada ... rode a série lá.
// Per-agente-worktree quebraria a cadeia." Uma worktree por MILESTONE (não
// por issue): as sub-issues trocam de branch dentro da MESMA worktree ao
// longo da série. `agent sync start` recusa nome/branch já existente — se
// outra janela já estiver rodando ESTE milestone, abortamos (não forçamos).

phase('Isolate')

const agentName = `milestone-${discovery.milestone_number}`
log(`Isolando o pipeline em worktree dedicada (${agentName})…`)

const isolateResult = await runPrismanage([
  'agent', 'sync', 'start', agentName,
  '--task', `implementar milestone #${discovery.milestone_number} em série`,
])
const isolateData = firstResult(isolateResult)

if (!isolateData?.ok) {
  log(`ABORTADO: worktree "${agentName}" indisponível (provável outra janela já rodando este milestone).`)
  return {
    status: 'aborted',
    reason: 'milestone_already_running',
    details: isolateData?.message ?? isolateResult,
    hint: `prismanage agent check status ${agentName}`,
  }
}

const agentInfo = isolateData.agent ?? {}
WORKDIR = agentInfo.path || WORKDIR
log(`Worktree isolada: ${WORKDIR} (branch ${agentInfo.branch ?? '?'}) — a série roda LÁ, não no dir principal.`)

// ── Phase 1.6: Classify (roster buscado 1x fora do loop) ────────────────────

phase('Classify')

// Descoberta DINÂMICA de papéis de implementor — sem hardcodar quantidade/nomes.
// Sem agents.personas configurado (ou com só 1 papel), roster retorna 0/1 item:
// cada issue cai no papel legado único, ZERO chamada extra de classificação por
// issue — comportamento idêntico ao anterior a esta fase existir.
const rosterResult = await runPrismanage(['agent', 'check', 'roster', '--role-group', 'implementor'])
const implementorRoles = firstResult(rosterResult)?.roster ?? []

phase('Implement')

// ── Phase 2+3: Implement (github-implementor) → Review (pr-reviewer) por issue, EM SÉRIE ─

const results = []

// Cache de persona por papel (chamada de CLI barata, não agent() — mas trivial
// de evitar repetir quando implementorRole não muda entre issues, caso comum
// com roster 0/1 papel). Continua correto quando o papel VARIA entre issues
// (roster > 1): cada papel novo é buscado 1x e fica cacheado para o resto da série.
const personaCache = new Map()

for (const issue of discovery.issues) {
  log(`— Issue #${issue.number}: implementando…`)

  // Classificação por issue (só roda se houver >1 papel configurado).
  let implementorRole = 'implementor'
  let claudeAgentType = 'github-implementor'
  if (implementorRoles.length === 1) {
    implementorRole = implementorRoles[0].role
    claudeAgentType = implementorRoles[0].claude_agent
  } else if (implementorRoles.length > 1) {
    const classification = await agent(
      await loadInstruction('classifier', {
        rolesList: implementorRoles.map(r => r.role).join(', '),
        issueTitle: issue.title,
        issueNumber: issue.number,
        repo: REPO,
      }),
      { schema: classifySchema(implementorRoles), label: `classifier-${issue.number}`, phase: 'Classify' },
    )
    implementorRole = classification?.role ?? implementorRoles[0].role
    claudeAgentType = implementorRoles.find(r => r.role === implementorRole)?.claude_agent ?? 'github-implementor'
  }

  // Persona (se configurada) — preamble é só um REFORÇO explícito: o próprio
  // subagente (Passo 0 do seu .md) também se auto-identifica via Bash, mas
  // pode não saber qual dos vários papéis está representando nesta invocação
  // específica quando há mais de um — por isso o role é sempre dito aqui.
  let personaData = personaCache.get(implementorRole)
  if (personaData === undefined) {
    const personaResult = await runPrismanage(['agent', 'check', 'persona', implementorRole])
    personaData = firstResult(personaResult)
    personaCache.set(implementorRole, personaData)
  }
  // Guarda: persona sem email (config futura incompleta) não pode gerar
  // `user.email="null"` no commit — omite o `-c user.email` quando falsy.
  const personaIdentity = personaData?.has_persona
    ? (personaData.persona.email
      ? `git -c user.name="${personaData.persona.name}" -c user.email="${personaData.persona.email}"`
      : `git -c user.name="${personaData.persona.name}"`)
    : null
  const personaNote = personaData?.has_persona
    ? `Identidade desta invocação: você é ${personaData.persona.name}${personaData.persona.title ? `, ${personaData.persona.title}` : ''}.${personaData.persona.voice ? ` Voz: ${personaData.persona.voice}.` : ''} Para o Passo 0 (identidade), use o papel "${implementorRole}" (não o literal do seu arquivo de definição): \`prismanage agent check persona ${implementorRole} --json\`. Commite com \`${personaIdentity}\`.`
    : `Papel desta invocação: "${implementorRole}" (sem persona configurada — identidade padrão).`

  let impl = await agent(
    await loadInstruction('pipeline-implementor', {
      issueNumber: issue.number,
      issueTitle: issue.title,
      workdir: WORKDIR,
      repo: REPO,
      personaNote,
      milestoneTitle: discovery.milestone_title,
    }),
    { agentType: claudeAgentType, schema: IMPL_SCHEMA_STRICT, label: `${implementorRole}-${issue.number}`, phase: 'Implement' },
  )

  if (!impl?.ok) {
    log(`Issue #${issue.number}: implementação falhou (${impl?.message ?? 'sem detalhe'}) — interrompendo a série (dependências)`)
    results.push({ issue_number: issue.number, ok: false, stage: 'implement', message: impl?.message ?? 'falhou' })
    break
  }

  // IMPL_SCHEMA exige issue_number de volta — usa-se aqui como checagem de
  // sanidade (nunca lido antes disso): se o implementador ecoou um número
  // diferente do que a série pediu, é sinal de cross-talk entre issues da
  // série (ex.: confundiu #N com a issue anterior/seguinte). Não aborta —
  // é sinal de alerta, o diff real ainda é a fonte de verdade — mas fica
  // visível no log em vez de passar em silêncio.
  if (impl.issue_number !== issue.number) {
    log(`AVISO: implementor reportou issue_number=${impl.issue_number}, esperado #${issue.number} — possível cross-talk entre issues da série`)
  }

  // Estado do pipeline anda junto com o trabalho (CLAUDE.md: "ao terminar:
  // sync state N review --actor implementor"). Best-effort — não derruba a série.
  const stateResult = await runPrismanage([
    'github', 'sync', 'state', String(issue.number), 'review',
    '--note', `implementação concluída — ${(impl.commits ?? []).length} commit(s)`,
    '--actor', 'implementor',
  ])
  if (!firstResult(stateResult)?.ok) {
    log(`AVISO: não foi possível marcar pipeline:review na #${issue.number} (best-effort, prosseguindo)`)
  }

  // Review com loop de fix (máx. MAX_FIX_CYCLES)
  let verdict = null
  const reviewerMeta = await getInstructionMeta('branch-reviewer')
  for (let cycle = 0; cycle <= MAX_FIX_CYCLES; cycle++) {
    const review = await agent(
      await loadInstruction('branch-reviewer', {
        branch: impl.branch,
        issueNumber: issue.number,
        workdir: WORKDIR,
        repo: REPO,
        packetBlock: packetBlock(issue.number, 'pr-reviewer', { repo: REPO }),
      }),
      { agentType: reviewerMeta.agents, schema: REVIEW_SCHEMA, label: `review-${issue.number}-c${cycle}`, phase: 'Review' },
    )

    verdict = review?.verdict ?? 'reject'
    const errors = (review?.bugs ?? []).filter(b => b.severity === 'error')
    log(`Issue #${issue.number} ciclo ${cycle}: ${verdict} (${errors.length} erro(s))`)

    if (verdict === 'approve') break
    if (verdict === 'reject' || cycle === MAX_FIX_CYCLES) break

    // NOTA (investigado, não corrigido como "ponteiro" — ver relatório): o
    // packet do implementor (`check packet --role implementor`) inclui uma
    // seção "reviews", mas ela é só um resumo de 1 linha por ciclo
    // (`c<N> — <assinatura> — <verdict>`) sem file/line/description/fix —
    // ver context-read.mjs `buildReviewsOutcome`. Substituir este payload por
    // um ponteiro ao packet cortaria o fixer da lista real de bugs. Mantido
    // como JSON — só remove `severity` (constante 'error' após o filter acima,
    // logo redundante dentro do próprio payload).
    const errorsForPrompt = errors.map(({ file, line, description, fix }) => ({ file, line, description, fix }))

    impl = await agent(
      await loadInstruction('issue-fixer', {
        issueNumber: issue.number,
        branch: impl.branch,
        repo: REPO,
        bugsJson: JSON.stringify(errorsForPrompt, null, 2),
        personaNote,
        workdir: WORKDIR,
      }),
      { agentType: claudeAgentType, schema: IMPL_SCHEMA_STRICT, label: `fix-${implementorRole}-${issue.number}-c${cycle}`, phase: 'Implement' },
    )
    if (!impl?.ok) { verdict = 'reject'; break }
  }

  // IMPL_SCHEMA exige files_changed/summary/commits do implementor mas, até
  // aqui, nada no script os lia depois de pedidos (achado da mesma varredura
  // de Fix 13/14) — o implementor gastava tokens compilando essa info e ela
  // era descartada. Diferente de prismanage-task.mjs (que tem um PR como
  // "ponteiro" natural pro diff), este workflow NÃO abre PR por issue — não
  // há outro lugar pra essa info aparecer. Em vez de parar de pedir, surfaça
  // no resultado (custo zero: já foi gerado, só não estava sendo lido).
  results.push({
    issue_number: issue.number,
    ok: verdict === 'approve',
    stage: 'review',
    verdict,
    branch: impl?.branch,
    files_changed: impl?.files_changed,
    summary: impl?.summary,
    commits: impl?.commits,
  })

  if (verdict !== 'approve') {
    log(`Issue #${issue.number}: ${verdict} após ${MAX_FIX_CYCLES} ciclo(s) — escale ao spec-planner p/ re-especificar. Série interrompida.`)
    break
  }
}

const succeeded = results.filter(r => r.ok).length
const failed = results.length - succeeded

log(`Concluído: ${succeeded} aprovada(s), ${failed} falha(s), ${discovery.issues.length - results.length} não iniciada(s)`)

// NÃO chamamos `agent sync finish/remove` aqui — devolvemos a worktree para o
// orquestrador revisar antes de descartá-la (mesmo padrão de agent-task.mjs,
// que devolve `branch` e deixa o caller decidir).
return {
  status: failed === 0 && results.length === discovery.issues.length ? 'done' : 'partial',
  milestone_number: discovery.milestone_number,
  milestone_title: discovery.milestone_title,
  worktree: WORKDIR,
  agent_name: agentName,
  total: discovery.issues.length,
  succeeded,
  failed,
  results,
  next_steps: failed > 0
    ? 'Issue reprovada volta ao spec-planner para re-especificação'
    : `Push/PR por issue (cwd = ${WORKDIR} — a detecção de branch é pelo cwd): prismanage github sync push && prismanage github sync pr. Ao concluir a série: prismanage agent sync finish ${agentName}`,
}
