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

// ── prismanage helper (mesmo padrão de prismanage-task.mjs) ─────────────────────

let PRISMANAGE_ENTRY = null // resolvido lazy, uma vez

function safeJsonParse(raw) {
  if (!raw) return null
  try { return JSON.parse(raw) } catch { return null }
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
  if (!parsed) throw new Error(`prismanage retornou output não-JSON: ${String(out).slice(0, 200)}`)
  return parsed
}

const DISCOVERY_SCHEMA = {
  type: 'object',
  required: ['milestone_number', 'milestone_title', 'issues'],
  properties: {
    milestone_number: { type: 'number' },
    milestone_title: { type: 'string' },
    // `body` NÃO faz parte do schema — é lido no caminho comum (roster 0/1
    // papel) só pelo github-implementor via `check packet`, nunca por este
    // script. Buscar/schematizar o body de TODAS as issues do milestone aqui
    // era desperdício puro (custo escala com o tamanho do milestone). O único
    // consumidor real (classificação multi-papel) busca o body JUST-IN-TIME,
    // só da issue sendo classificada — ver branch `implementorRoles.length > 1`.
    issues: {
      type: 'array',
      items: {
        type: 'object',
        required: ['number', 'title'],
        properties: {
          number: { type: 'number' },
          title: { type: 'string' },
        },
      },
    },
  },
}

const IMPL_SCHEMA = {
  type: 'object',
  required: ['issue_number', 'ok'],
  properties: {
    issue_number: { type: 'number' },
    ok: { type: 'boolean' },
    branch: { type: 'string' },
    commits: { type: 'array', items: { type: 'string' } },
    files_changed: { type: 'array', items: { type: 'string' } },
    summary: { type: 'string' },
    message: { type: 'string' },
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
  },
}

// ── Phase 1: Discover ────────────────────────────────────────────────────────

phase('Discover')
log('Buscando milestone ativo e issues abertas…')

// A ORDEM vem do CLI (determinística) — o agente só executa comandos e junta os dados.
const discovery = await agent(
  `Você é um executor de comandos — NÃO tome nenhuma decisão. Execute e retorne.

1. Fila determinística (a ordem já vem resolvida pelo CLI — topological sort por dependências):
   \`\`\`
   prismanage github check queue ${args?.milestone_number ? `--milestone ${args.milestone_number} ` : ''}--json
   \`\`\`
   De \`results[0]\`: extraia \`milestone_number\`, \`milestone_title\` e \`queue\` (array já ordenado; ignore issues com \`playbook_ok: false\` — reporte-as em vez de implementá-las).

2. Títulos (a fila não os inclui; NÃO peça body aqui — ninguém no caminho comum
   o lê, e o corpo de todas as issues do milestone escala mal):
   \`\`\`
   gh issue list --repo ${REPO} --milestone "<milestone_title>" --state open --json number,title --limit 100
   \`\`\`
   Faça o join por \`number\`, preservando EXATAMENTE a ordem da fila do passo 1.

3. Retorne milestone_number, milestone_title e o array de issues { number, title } na ordem da fila.`,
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
    const CLASSIFY_SCHEMA = {
      type: 'object',
      required: ['role'],
      properties: { role: { type: 'string', enum: implementorRoles.map(r => r.role) } },
    }
    const classification = await agent(
      `Classifique a issue abaixo em UM destes papéis: ${implementorRoles.map(r => r.role).join(', ')}.

Título: ${issue.title}
Busque o corpo SÓ desta issue (não a lista inteira do milestone) antes de decidir:
  gh issue view ${issue.number} --repo ${REPO} --json body --jq .body

Responda só com o "role" mais adequado ao TIPO de trabalho que a issue pede.`,
      { schema: CLASSIFY_SCHEMA, label: `classifier-${issue.number}`, phase: 'Classify' },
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
    `${personaNote}

Implemente a issue abaixo no repositório ${REPO}. Seu contexto é o recorte por
papel (check packet, abaixo) — é o contrato; siga a especificação à risca; se for
ambígua, retorne ok:false com a dúvida exata (NÃO improvise).

CONTEXTO (carregue PRIMEIRO — montado FORA da janela do orquestrador):
  prismanage github check packet ${issue.number} --role implementor
Esse recorte por papel = body-playbook + spec + reviews + journal.
Fallback se o comando degradar (sem auth/rede, seções marcadas [missing]):
  gh issue view ${issue.number} --repo ${REPO} --json state,body

VERIFICAÇÃO OBRIGATÓRIA (você não escolhe os comandos — eles estão declarados na issue):
após implementar e ANTES de commitar, rode:
  prismanage github check gates ${issue.number}
Só finalize com ok:true se TODOS os gates passarem; se falhar, corrija e rode de novo.

WORKTREE ISOLADA (leia antes do seu Passo 1 — o orquestrador JÁ isolou o
pipeline inteiro deste milestone, o padrão "raiz principal" do seu Passo 1
NÃO se aplica aqui): trabalhe SEMPRE dentro de ${WORKDIR}. Se a branch da
issue #${issue.number} ainda não existir em lugar nenhum, crie-a ali mesmo
(não na raiz principal do repo):
  git -C "${WORKDIR}" fetch origin
  git -C "${WORKDIR}" checkout -b <tipo>/issue-${issue.number} origin/master
  cd "${WORKDIR}"

issue_number: ${issue.number}
title: ${issue.title}
milestone_title: ${discovery.milestone_title}
workdir: ${WORKDIR}`,
    { agentType: claudeAgentType, schema: IMPL_SCHEMA, label: `${implementorRole}-${issue.number}`, phase: 'Implement' },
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
  for (let cycle = 0; cycle <= MAX_FIX_CYCLES; cycle++) {
    const review = await agent(
      `Revise o diff da branch abaixo contra a issue-playbook. Bloqueie bugs E violações
de arquitetura (DRY, ports & adapters, factory/registry, ISP, camadas).

pr_number: (ainda sem PR — revise a branch)
branch: ${impl.branch}
issue_number: ${issue.number}
workdir: ${WORKDIR}

O contrato (carregue PRIMEIRO — recorte por papel, FORA da janela do orquestrador):
  prismanage github check packet ${issue.number} --role pr-reviewer
Fallback se degradar (sem auth/rede): gh issue view ${issue.number} --repo ${REPO} --json state,body`,
      { agentType: 'pr-reviewer', schema: REVIEW_SCHEMA, label: `review-${issue.number}-c${cycle}`, phase: 'Review' },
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
      `${personaNote}

Corrija os problemas apontados pela revisão na branch ${impl.branch} (issue #${issue.number}).
NÃO reimplemente do zero; corrija exatamente os itens listados e commite.

branch: ${impl.branch}
issue_number: ${issue.number}
workdir: ${WORKDIR}

Bugs a corrigir (todos severity=error):
${JSON.stringify(errorsForPrompt, null, 2)}

Contrato (carregue PRIMEIRO — recorte por papel, FORA da janela do orquestrador):
  prismanage github check packet ${issue.number} --role implementor
Fallback se degradar (sem auth/rede): gh issue view ${issue.number} --repo ${REPO} --json state,body`,
      { agentType: claudeAgentType, schema: IMPL_SCHEMA, label: `fix-${implementorRole}-${issue.number}-c${cycle}`, phase: 'Implement' },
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
