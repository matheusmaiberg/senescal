// Template engine mínimo (Handlebars-like subset) para instruções .md.
// Sem dependências externas. Suporta:
//
//   {{var}}                  substituição simples (falsy → vazio)
//   {{{var}}}                raw (idêntico a {{var}} p/ prompts — sem escape HTML)
//   {{#if var}}...{{/if}}    condicional
//   {{#if var}}...{{else}}...{{/if}}   com branch negativo
//   {{#each arr}}...{{/each}} iteração — dentro: {{.}}, {{.key}}, {{@index}}
//
// Design choices:
//   - Falsy = undefined | null | false | '' (zero é truthy, útil p/ ciclos)
//   - Aninhamento de {{#if}} NÃO suportado (os prompts atuais não usam).
//     Regex non-greedy resolve o caso comum; nested exigiria parser real.
//   - Chaves literais no texto: não há escape. Se um dia precisar, usar
//     `&#123;&#123;` e pós-processar (hoje nenhum prompt tem isso).

const IF_RE = /\{\{#if\s+(\w+)\}\}([\s\S]*?)\{\{\/if\}\}/g
const IF_ELSE_RE = /\{\{#if\s+(\w+)\}\}([\s\S]*?)\{\{else\}\}([\s\S]*?)\{\{\/if\}\}/g
const EACH_RE = /\{\{#each\s+(\w+)\}\}([\s\S]*?)\{\{\/each\}\}/g
const VAR_RE = /\{\{\{?(\w+)\}\}\}?/g
const EACH_DOT_RE = /\{\{\.\}\}/g
const EACH_DOT_KEY_RE = /\{\{\.(\w+)\}\}/g
const EACH_INDEX_RE = /\{\{@index\}\}/g

function isTruthy(v) {
  return v != null && v !== false && v !== ''
}

/**
 * Renderiza `template` com `vars`. Substituições fora de `vars` viram vazio.
 * Ordem: (1) if+else, (2) if simples, (3) each, (4) vars.
 *
 * Processar if+else antes do if simples evita que o regex do if simples
 * consuma o `{{else}}` de dentro.
 */
export function renderTemplate(template, vars = {}) {
  if (typeof template !== 'string') {
    throw new TypeError(`renderTemplate: template deve ser string, veio ${typeof template}`)
  }
  let out = template

  // 1. {{#if var}}...{{else}}...{{/if}}
  out = out.replace(IF_ELSE_RE, (_match, name, ifBlock, elseBlock) =>
    isTruthy(vars[name]) ? ifBlock : elseBlock
  )

  // 2. {{#if var}}...{{/if}} (sem else)
  out = out.replace(IF_RE, (_match, name, block) =>
    isTruthy(vars[name]) ? block : ''
  )

  // 3. {{#each arr}}...{{/each}}
  out = out.replace(EACH_RE, (_match, name, block) => {
    const arr = vars[name]
    if (!Array.isArray(arr)) return ''
    return arr.map((item, index) => {
      let s = block
      s = s.replace(EACH_INDEX_RE, String(index))
      s = s.replace(EACH_DOT_KEY_RE, (_m, key) =>
        (item != null && typeof item === 'object') ? (item[key] ?? '') : ''
      )
      s = s.replace(EACH_DOT_RE, () => {
        if (item == null) return ''
        if (typeof item === 'object') return JSON.stringify(item)
        return String(item)
      })
      return s
    }).join('')
  })

  // 4. {{var}} e {{{var}}}
  out = out.replace(VAR_RE, (_match, name) => {
    const v = vars[name]
    return v == null ? '' : String(v)
  })

  return out
}
