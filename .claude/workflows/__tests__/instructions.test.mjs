// Snapshot tests das instructions .md — zero regressão. Cada teste:
//   1. renderiza a instruction com vars de exemplo (cobrindo required + algumas optional)
//   2. compara com o snapshot salvo em __tests__/__snapshots__/<name>.txt
//
// Primeiro run cria os snapshots (created=true, teste passa). Runs subsequentes
// comparam byte-a-byte — qualquer mudança em instructions/*.md exige re-capturar
// o snapshot (apagar o .txt e re-rodar) OU atualizar o .txt manualmente.
//
// Por que snapshot (e não assertions pontuais): o conteúdo dos prompts é
// majoritariamente prosa. Testar por substring ("deve conter X") é frágil
// (mudou uma vírgula, passa); testar byte-a-byte com snapshot é rigoroso e
// fácil de atualizar quando a mudança é INTENCIONAL.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { loadInstruction, _clearCache, listInstructions } from '../lib/instructions.mjs'
import { matchSnapshot } from './lib/snapshots.mjs'

// Limpa cache entre testes — cada teste carrega o .md do zero, evita
// masking de bugs de cache (ex.: editar .md entre testes e o cache esconder).
test.beforeEach(() => _clearCache())

// ── discovery (listar .md) ─────────────────────────────────────────────────

test('listInstructions: retorna todos os 14 .md', async () => {
  const list = await listInstructions()
  assert.deepStrictEqual(
    [...list].sort(),
    [
      'branch-reviewer',
      'classifier',
      'code-reviewer-task',
      'discover-milestone',
      'executor',
      'generate-milestone',
      'issue-fixer',
      'issue-implementor',
      'issue-replanner',
      'pipeline-implementor',
      'planner',
      'pr-reviewer',
      'pr-reviewer-publish',
      'verify-plan',
    ]
  )
})

// ── snapshot tests ─────────────────────────────────────────────────────────
//
// Cada teste passa vars required + algumas optional (exercitando {{#if}}
// truthy E falsy quando aplicável). O snapshot captura o output COMPLETO —
// qualquer mudança no .md (inclusive whitespace) falha o teste.

test('snapshot: executor', async () => {
  const rendered = await loadInstruction('executor', {
    task: 'Implementar feature X',
    context: 'Detalhes adicionais',
    issue: '42',
    packetBlock: '## Contrato\nCarregue primeiro.',
  })
  const r = await matchSnapshot('executor', rendered)
  if (r.created) return
  assert.strictEqual(rendered, r.expected, `snapshot divergiu — ${r.file}`)
})

test('snapshot: executor (minimal — só required)', async () => {
  const rendered = await loadInstruction('executor', { task: 'Fazer Y' })
  const r = await matchSnapshot('executor-minimal', rendered)
  if (r.created) return
  assert.strictEqual(rendered, r.expected, `snapshot divergiu — ${r.file}`)
})

test('snapshot: code-reviewer-task', async () => {
  const rendered = await loadInstruction('code-reviewer-task', {
    task: 'Refatorar Z',
    summary: 'Moveu X pra Y',
    branch: 'refactor/issue-10',
    filesChanged: 'a.mjs, b.mjs',
    commits: 'abc123; def456',
    warnings: 'check manual recomendado',
    packetBlock: '**Contrato**: ...',
  })
  const r = await matchSnapshot('code-reviewer-task', rendered)
  if (r.created) return
  assert.strictEqual(rendered, r.expected, `snapshot divergiu — ${r.file}`)
})

test('snapshot: pr-reviewer', async () => {
  const rendered = await loadInstruction('pr-reviewer', {
    prNumber: 42,
    prTitle: 'feat(x): y',
    branch: 'feat/issue-42',
    repo: 'matheusmaiberg/prismanage.ai',
    diffCmd: 'gh pr diff 42 --repo matheusmaiberg/prismanage.ai',
    packetBlock: '**Contrato**: ...',
    issueNumber: 42,
  })
  const r = await matchSnapshot('pr-reviewer', rendered)
  if (r.created) return
  assert.strictEqual(rendered, r.expected, `snapshot divergiu — ${r.file}`)
})

test('snapshot: branch-reviewer', async () => {
  const rendered = await loadInstruction('branch-reviewer', {
    branch: 'feat/issue-100',
    issueNumber: 100,
    workdir: '/tmp/worktrees/milestone-9',
    repo: 'matheusmaiberg/prismanage.ai',
    packetBlock: '**Contrato**: ...',
  })
  const r = await matchSnapshot('branch-reviewer', rendered)
  if (r.created) return
  assert.strictEqual(rendered, r.expected, `snapshot divergiu — ${r.file}`)
})

test('snapshot: pr-reviewer-publish', async () => {
  const rendered = await loadInstruction('pr-reviewer-publish', {
    prNumber: 42,
    branch: 'feat/issue-42',
    issueNumber: 42,
    packetBlock: '**Contrato**: ...',
  })
  const r = await matchSnapshot('pr-reviewer-publish', rendered)
  if (r.created) return
  assert.strictEqual(rendered, r.expected, `snapshot divergiu — ${r.file}`)
})

test('snapshot: issue-implementor', async () => {
  const rendered = await loadInstruction('issue-implementor', {
    task: 'Implementar X',
    issueNumber: 100,
    branch: 'feat/issue-100',
    context: 'Contexto extra',
    personaPreamble: 'Você é Fulano de Tal, implementor.',
  })
  const r = await matchSnapshot('issue-implementor', rendered)
  if (r.created) return
  assert.strictEqual(rendered, r.expected, `snapshot divergiu — ${r.file}`)
})

test('snapshot: pipeline-implementor', async () => {
  const rendered = await loadInstruction('pipeline-implementor', {
    issueNumber: 100,
    issueTitle: 'Implementar X',
    workdir: '/tmp/worktrees/milestone-9',
    repo: 'matheusmaiberg/prismanage.ai',
    personaNote: 'Você é Fulano.',
    milestoneTitle: 'app-layer/f1',
  })
  const r = await matchSnapshot('pipeline-implementor', rendered)
  if (r.created) return
  assert.strictEqual(rendered, r.expected, `snapshot divergiu — ${r.file}`)
})

test('snapshot: issue-fixer', async () => {
  const rendered = await loadInstruction('issue-fixer', {
    issueNumber: 100,
    branch: 'feat/issue-100',
    workdir: '/tmp/worktrees/milestone-9',
    repo: 'matheusmaiberg/prismanage.ai',
    bugsJson: '[{"file":"a.mjs","line":10,"description":"bug","fix":"trocar X por Y"}]',
    personaNote: 'Você é Fulano.',
  })
  const r = await matchSnapshot('issue-fixer', rendered)
  if (r.created) return
  assert.strictEqual(rendered, r.expected, `snapshot divergiu — ${r.file}`)
})

test('snapshot: classifier', async () => {
  const rendered = await loadInstruction('classifier', {
    rolesList: 'implementor, schema-implementor',
    issueTitle: 'Adicionar tabela X',
    issueNumber: 100,
    repo: 'matheusmaiberg/prismanage.ai',
  })
  const r = await matchSnapshot('classifier', rendered)
  if (r.created) return
  assert.strictEqual(rendered, r.expected, `snapshot divergiu — ${r.file}`)
})

test('snapshot: discover-milestone (com milestoneNumber)', async () => {
  const rendered = await loadInstruction('discover-milestone', {
    repo: 'matheusmaiberg/prismanage.ai',
    milestoneNumber: 9,
  })
  const r = await matchSnapshot('discover-milestone', rendered)
  if (r.created) return
  assert.strictEqual(rendered, r.expected, `snapshot divergiu — ${r.file}`)
})

test('snapshot: discover-milestone (sem milestoneNumber)', async () => {
  const rendered = await loadInstruction('discover-milestone', {
    repo: 'matheusmaiberg/prismanage.ai',
  })
  const r = await matchSnapshot('discover-milestone-no-milestone', rendered)
  if (r.created) return
  assert.strictEqual(rendered, r.expected, `snapshot divergiu — ${r.file}`)
})

test('snapshot: generate-milestone', async () => {
  const rendered = await loadInstruction('generate-milestone', {
    feature: 'app-layer',
    fase: 1,
  })
  const r = await matchSnapshot('generate-milestone', rendered)
  if (r.created) return
  assert.strictEqual(rendered, r.expected, `snapshot divergiu — ${r.file}`)
})

test('snapshot: planner', async () => {
  const rendered = await loadInstruction('planner', {
    feature: 'app-layer',
    fase: 1,
    milestoneNumber: 9,
    milestoneTitle: 'app-layer/f1 — Desacoplamento',
  })
  const r = await matchSnapshot('planner', rendered)
  if (r.created) return
  assert.strictEqual(rendered, r.expected, `snapshot divergiu — ${r.file}`)
})

test('snapshot: verify-plan', async () => {
  const rendered = await loadInstruction('verify-plan', {
    milestoneNumber: 9,
    issuesList: '100, 101, 102',
  })
  const r = await matchSnapshot('verify-plan', rendered)
  if (r.created) return
  assert.strictEqual(rendered, r.expected, `snapshot divergiu — ${r.file}`)
})

test('snapshot: issue-replanner', async () => {
  const rendered = await loadInstruction('issue-replanner', {
    feature: 'app-layer',
    fase: 1,
    milestoneNumber: 9,
    problems: 'playbook_ok=false em #100 (falta Objetivo)',
    umbrellaIssue: 99,
    issuesList: '100, 101, 102',
  })
  const r = await matchSnapshot('issue-replanner', rendered)
  if (r.created) return
  assert.strictEqual(rendered, r.expected, `snapshot divergiu — ${r.file}`)
})

// ── validações de contrato (frontmatter) ───────────────────────────────────

test('parseInstruction: dotted keys viram objetos aninhados', async () => {
  // Teste unitário do parser — não depende do snapshot, valida o formato.
  // O parser é puro: single-value sem vírgula → string (não array).
  // A normalização pra array acontece no loadInstruction (via toArray).
  const { parseInstruction } = await import('../lib/instructions.mjs')
  const { meta } = parseInstruction(
    '---\nname: foo\nversion: 2\nvars.required: a, b\nvars.optional: c\nagents: github-implementor\n---\nbody',
    'test'
  )
  // vars.required tem vírgula → array; vars.optional single-value → string
  assert.deepStrictEqual(meta.vars, { required: ['a', 'b'], optional: 'c' })
  assert.strictEqual(meta.version, 2)
  assert.strictEqual(meta.agents, 'github-implementor')
})

test('loadInstruction: variável required ausente → throw', async () => {
  await assert.rejects(
    () => loadInstruction('executor', {}),
    /variável obrigatória ausente: "task"/
  )
})

test('loadInstruction: variável required vazia → throw', async () => {
  await assert.rejects(
    () => loadInstruction('executor', { task: '' }),
    /variável obrigatória ausente: "task"/
  )
})

test('parseInstruction: frontmatter mal-formado → throw', async () => {
  const { parseInstruction } = await import('../lib/instructions.mjs')
  assert.throws(
    () => parseInstruction('sem frontmatter aqui', 'test'),
    /frontmatter inválido/
  )
})

test('parseInstruction: linha inválida no frontmatter → throw', async () => {
  const { parseInstruction } = await import('../lib/instructions.mjs')
  assert.throws(
    () => parseInstruction('---\nname: ok\nlinha-sem-colon\n---\nbody', 'test'),
    /linha inválida/
  )
})

test('parseInstruction: valores literais (bool/null/number/array)', async () => {
  const { parseInstruction } = await import('../lib/instructions.mjs')
  const { meta } = parseInstruction(
    '---\nname: x\nflag: true\nother: false\nnothing: null\ncount: 42\nlist: a, b, c\nempty: []\n---\n',
    'test'
  )
  assert.strictEqual(meta.flag, true)
  assert.strictEqual(meta.other, false)
  assert.strictEqual(meta.nothing, null)
  assert.strictEqual(meta.count, 42)
  assert.deepStrictEqual(meta.list, ['a', 'b', 'c'])
  assert.deepStrictEqual(meta.empty, [])
})
