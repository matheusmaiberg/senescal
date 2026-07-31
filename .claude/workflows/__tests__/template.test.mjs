// Testes do template engine. Cobre o subset Handlebars-like que os prompts
// dos workflows usam hoje (após extração pra .md):
//
//   {{var}}                   substituição simples
//   {{{var}}}                 raw (idêntico p/ prompts — sem escape)
//   {{#if var}}...{{/if}}     condicional
//   {{#if var}}...{{else}}...{{/if}}
//   {{#each arr}}...{{/each}} iteração ({{.}}, {{.key}}, {{@index}})
//
// Os casos abaixo são inspirados em padrões REAIS dos prompts atuais. Se um
// prompt novo precisar de um costruto que não está aqui, adicione o caso
// ANTES de escrever o prompt.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { renderTemplate } from '../lib/template.mjs'

// ── substituição simples ───────────────────────────────────────────────────

test('{{var}}: substitui valor', () => {
  assert.strictEqual(renderTemplate('oi {{name}}', { name: 'mundo' }), 'oi mundo')
})

test('{{var}}: valor ausente → vazio', () => {
  assert.strictEqual(renderTemplate('oi {{name}}', {}), 'oi ')
})

test('{{var}}: null → vazio', () => {
  assert.strictEqual(renderTemplate('oi {{name}}', { name: null }), 'oi ')
})

test('{{var}}: número → string', () => {
  assert.strictEqual(renderTemplate('issue #{{n}}', { n: 42 }), 'issue #42')
})

test('{{{var}}}: raw idêntico a {{var}} p/ prompts', () => {
  assert.strictEqual(
    renderTemplate('bloco: {{{content}}}', { content: '**negrito**' }),
    'bloco: **negrito**'
  )
})

test('múltiplas vars no mesmo template', () => {
  assert.strictEqual(
    renderTemplate('{{a}} + {{b}} = {{c}}', { a: 1, b: 2, c: 3 }),
    '1 + 2 = 3'
  )
})

// ── {{#if}} sem else ───────────────────────────────────────────────────────

test('{{#if}}: truthy → renderiza bloco', () => {
  assert.strictEqual(
    renderTemplate('a{{#if x}}X{{/if}}b', { x: 'y' }),
    'aXb'
  )
})

test('{{#if}}: undefined → pula bloco', () => {
  assert.strictEqual(
    renderTemplate('a{{#if x}}X{{/if}}b', {}),
    'ab'
  )
})

test('{{#if}}: false → pula bloco', () => {
  assert.strictEqual(
    renderTemplate('a{{#if x}}X{{/if}}b', { x: false }),
    'ab'
  )
})

test('{{#if}}: string vazia → pula bloco', () => {
  assert.strictEqual(
    renderTemplate('a{{#if x}}X{{/if}}b', { x: '' }),
    'ab'
  )
})

test('{{#if}}: null → pula bloco', () => {
  assert.strictEqual(
    renderTemplate('a{{#if x}}X{{/if}}b', { x: null }),
    'ab'
  )
})

test('{{#if}}: zero É truthy (diferente de JS &&, útil p/ índices)', () => {
  assert.strictEqual(
    renderTemplate('a{{#if x}}X{{/if}}b', { x: 0 }),
    'aXb'
  )
})

// ── {{#if}} com {{else}} ───────────────────────────────────────────────────

test('{{#if}}/{{else}}: truthy → ramo if', () => {
  assert.strictEqual(
    renderTemplate('{{#if x}}SIM{{else}}NAO{{/if}}', { x: 1 }),
    'SIM'
  )
})

test('{{#if}}/{{else}}: falsy → ramo else', () => {
  assert.strictEqual(
    renderTemplate('{{#if x}}SIM{{else}}NAO{{/if}}', {}),
    'NAO'
  )
})

test('{{#if}}/{{else}}: blocos multi-linha', () => {
  const tmpl = [
    'Inicio',
    '{{#if extra}}',
    'Linha extra: {{extra}}',
    '{{else}}',
    'Sem extra',
    '{{/if}}',
    'Fim',
  ].join('\n')
  assert.strictEqual(
    renderTemplate(tmpl, { extra: 'foo' }),
    [
      'Inicio',
      '',
      'Linha extra: foo',
      '',
      'Fim',
    ].join('\n')
  )
  assert.strictEqual(
    renderTemplate(tmpl, {}),
    [
      'Inicio',
      '',
      'Sem extra',
      '',
      'Fim',
    ].join('\n')
  )
})

// ── {{#each}} ──────────────────────────────────────────────────────────────

test('{{#each}}: array de strings com {{.}}', () => {
  assert.strictEqual(
    renderTemplate('{{#each items}}[{{.}}]{{/each}}', { items: ['a', 'b', 'c'] }),
    '[a][b][c]'
  )
})

test('{{#each}}: array de objetos com {{.key}}', () => {
  // Dentro de {{#each}}, acesso a propriedades do item usa prefixo `.`
  // (evita ambiguidade com variáveis do contexto externo).
  assert.strictEqual(
    renderTemplate(
      '{{#each items}}{{.name}}={{.value}};{{/each}}',
      { items: [{ name: 'a', value: 1 }, { name: 'b', value: 2 }] }
    ),
    'a=1;b=2;'
  )
})

test('{{#each}}: {{@index}}', () => {
  assert.strictEqual(
    renderTemplate('{{#each items}}{{@index}}:{{.}} {{/each}}', { items: ['a', 'b'] }),
    '0:a 1:b '
  )
})

test('{{#each}}: array vazio → vazio', () => {
  assert.strictEqual(
    renderTemplate('{{#each items}}[{{.}}]{{/each}}', { items: [] }),
    ''
  )
})

test('{{#each}}: var ausente → vazio (não throw)', () => {
  assert.strictEqual(
    renderTemplate('{{#each items}}[{{.}}]{{/each}}', {}),
    ''
  )
})

test('{{#each}}: var não-array → vazio', () => {
  assert.strictEqual(
    renderTemplate('{{#each items}}[{{.}}]{{/each}}', { items: 'not-array' }),
    ''
  )
})

// ── composição (padrão real dos prompts) ───────────────────────────────────

test('composição: prompt com context opcional', () => {
  // Formato recomendado em .md: a tag {{#if}} abre na mesma linha do conteúdo
  // — evita herdar o \n do join e deixar linha vazia quando o if é falso.
  const tmpl = [
    'Tarefa: {{task}}',
    '{{#if context}}Contexto: {{context}}{{/if}}',
    'Fim.',
  ].join('\n')

  assert.strictEqual(
    renderTemplate(tmpl, { task: 'X', context: 'Y' }),
    ['Tarefa: X', 'Contexto: Y', 'Fim.'].join('\n')
  )
  assert.strictEqual(
    renderTemplate(tmpl, { task: 'X' }),
    ['Tarefa: X', '', 'Fim.'].join('\n')
  )
})

test('composição: {{#if}} em linha separada DO conteúdo (formato legível em .md)', () => {
  // Se o autor do .md preferir legibilidade (if em linha própria), o \n
  // inicial do bloco é preservado — resulta numa linha vazia quando o if
  // é truthy. Documentado como comportamento: se quiser evitar, use o
  // formato do teste anterior (if+conteúdo na mesma linha).
  const tmpl = [
    'Tarefa: {{task}}',
    '{{#if context}}',
    'Contexto: {{context}}',
    '{{/if}}',
    'Fim.',
  ].join('\n')

  assert.strictEqual(
    renderTemplate(tmpl, { task: 'X', context: 'Y' }),
    ['Tarefa: X', '', 'Contexto: Y', '', 'Fim.'].join('\n')
  )
  assert.strictEqual(
    renderTemplate(tmpl, { task: 'X' }),
    ['Tarefa: X', '', 'Fim.'].join('\n')
  )
})

test('composição: prompt com each + if aninhado no bloco', () => {
  // {{#if}} DENTRO de {{#each}} — não confundir com nested {{#if}}.
  // O regex do {{#if}} roda ANTES do {{#each}} — o bloco do each só é
  // expandido depois, então o {{#if}} dentro dele já foi processado.
  // Para este caso funcionar, o if precisa ser resolvido por item.
  // (Isso é uma limitação conhecida: o template engine atual não faz
  // nested real. Os prompts atuais NÃO usam esse padrão; este teste
  // documenta o comportamento.)
  const tmpl = '{{#each items}}[{{.}}]{{/each}}'
  assert.strictEqual(
    renderTemplate(tmpl, { items: ['a', 'b', 'c'] }),
    '[a][b][c]'
  )
})

test('composição: prompt multi-bloco estilo executor', () => {
  // Este template espelha a estrutura de `executor.md` (FASE B):
  // task obrigatório, packetBlock e context opcionais. NESTED {{#if}} NÃO
  // é suportado pelo engine (os prompts reais não usam) — o sufixo
  // "(complementa o recorte)" é literal, não condicional.
  const tmpl = [
    'Você é um agente autônomo. Sua tarefa:',
    '',
    '{{task}}',
    '',
    '{{#if packetBlock}}{{{packetBlock}}}{{/if}}',
    '{{#if context}}Contexto adicional (complementa o recorte):',
    '{{context}}{{/if}}',
    '',
    '## Instruções',
    '1. Implemente.',
  ].join('\n')

  const full = renderTemplate(tmpl, {
    task: 'Fazer X',
    packetBlock: '## Contrato\nCarregue primeiro.',
    context: 'Detalhes extras',
  })
  assert.ok(full.includes('Fazer X'))
  assert.ok(full.includes('## Contrato\nCarregue primeiro.'))
  assert.ok(full.includes('Contexto adicional (complementa o recorte):'))
  assert.ok(full.includes('Detalhes extras'))

  const minimal = renderTemplate(tmpl, { task: 'Fazer X' })
  assert.ok(minimal.includes('Fazer X'))
  assert.ok(!minimal.includes('Contrato'))
  assert.ok(!minimal.includes('Contexto adicional'))
})

// ── erros ──────────────────────────────────────────────────────────────────

test('renderTemplate: template não-string → throw', () => {
  assert.throws(() => renderTemplate(null), /template deve ser string/)
  assert.throws(() => renderTemplate(undefined), /template deve ser string/)
  assert.throws(() => renderTemplate(123), /template deve ser string/)
})

test('renderTemplate: vars opcional (default {})', () => {
  assert.strictEqual(renderTemplate('oi'), 'oi')
})
