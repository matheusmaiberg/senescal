/**
 * lib/schema.mjs — Validador genérico declarativo para `Persona` e `RoleSpec` (TG-02).
 *
 * Substitui a validação procedural de `personas.mjs` (só `name` + invariante
 * `tokenEnv→githubLogin` com `if`s explícitos) por um **descritor declarativo**
 * (objeto de dados: campos + invariantes) percorrido por um validador genérico
 * (`validate`) — zero `if` por campo. Cobre `Persona` (identidade) e `RoleSpec`
 * (capacidades, ver `lib/roles.mjs`), sem depender de `roles.mjs`.
 *
 * D-01 (docs/especificacoes/personas-registry/decisions.md): schema hand-rolled,
 * sem dependência nova (`zod`/`ajv`/`joi`) — `packages/cli` tem zero deps de
 * validação hoje e o domínio é 2 tipos/~10 campos; o peso de uma lib externa
 * (`zod` ~50kb min+gzip) não se paga e incharia o `@prismanage/cli` publicado
 * globalmente. Confirmado nesta implementação (TG-02).
 *
 * Camada 0: sem dependências internas (importável sem config carregado).
 */

/**
 * @typedef {object} FieldSpec
 * @property {'string'|'enum'|'object'} type
 * @property {boolean} [required] - obrigatório incondicionalmente (obrigatoriedade
 *   condicional vive em `invariants`, não aqui)
 * @property {boolean} [nullable] - `null` explícito é um valor válido (ex.: campos
 *   presentes em `DEFAULT_ROLE_SPECS` como `null` intencional, não ausência)
 * @property {string[]} [values] - obrigatório quando `type: 'enum'`
 */

/**
 * @typedef {object} Invariant
 * @property {{ field: string, equals?: * }} when - condição: presença do campo
 *   (sem `equals`) ou igualdade a um valor específico (`equals`)
 * @property {string[]} requires - campos exigidos quando a condição é verdadeira
 * @property {string} msg - descrição do invariante (documentação; a mensagem de
 *   erro efetiva é composta por `validate`, citando os campos faltantes)
 */

/**
 * @typedef {object} Descriptor
 * @property {string} typeName - rótulo do tipo usado na mensagem de erro genérica
 *   (ex.: "Persona", "RoleSpec")
 * @property {Record<string, FieldSpec>} fields
 * @property {Invariant[]} [invariants]
 * @property {(role: string, missing: string[]) => string} [formatError] - override
 *   da mensagem de campos faltantes (preserva mensagens já testadas/consumidas por
 *   callers existentes, ex. `validatePersona` de `personas.mjs`)
 */

/** @type {Descriptor} */
export const PERSONA_DESCRIPTOR = Object.freeze({
  typeName: 'Persona',
  fields: Object.freeze({
    name: Object.freeze({ type: 'string', required: true }),
    title: Object.freeze({ type: 'string', required: false }),
    voice: Object.freeze({ type: 'string', required: false }),
    githubLogin: Object.freeze({ type: 'string', required: false }),
    email: Object.freeze({ type: 'string', required: false }),
    tokenEnv: Object.freeze({ type: 'string', required: false }),
  }),
  invariants: Object.freeze([
    Object.freeze({
      when: Object.freeze({ field: 'tokenEnv' }),
      requires: Object.freeze(['githubLogin']),
      msg: 'tokenEnv exige githubLogin (modo completo é atômico)',
    }),
  ]),
  // Preserva a mensagem já testada/consumida (personas.test.mjs, tokens.mjs, github.mjs).
  formatError: (role, missing) =>
    `Persona "${role}" mal configurada em agents.personas — faltam campos: ${missing.join(', ')}`,
});

/** @type {Descriptor} */
export const ROLE_SPEC_DESCRIPTOR = Object.freeze({
  typeName: 'RoleSpec',
  fields: Object.freeze({
    color: Object.freeze({ type: 'string', required: false }),
    claudeAgent: Object.freeze({ type: 'string', required: false, nullable: true }),
    kind: Object.freeze({ type: 'enum', values: Object.freeze(['llm', 'gate', 'human']), required: true }),
    model: Object.freeze({ type: 'string', required: false, nullable: true }),
    view: Object.freeze({ type: 'object', required: false }),
  }),
  invariants: Object.freeze([
    Object.freeze({
      when: Object.freeze({ field: 'kind', equals: 'llm' }),
      requires: Object.freeze(['claudeAgent', 'model']),
      msg: 'kind "llm" exige claudeAgent e model (subagente Claude Code real)',
    }),
  ]),
});

/**
 * `true` se o valor conta como "presente" (obrigatoriedade satisfeita):
 * não é `undefined`, `null` nem string vazia.
 * @param {*} value
 * @returns {boolean}
 */
function isPresent(value) {
  return value !== undefined && value !== null && value !== '';
}

/**
 * `true` se `value` respeita o tipo declarado em `spec` — ausência (`undefined`)
 * sempre passa aqui (obrigatoriedade é responsabilidade de `required`/`invariants`,
 * não do type-check).
 * @param {FieldSpec} spec
 * @param {*} value
 * @returns {boolean}
 */
function typeOk(spec, value) {
  if (value === undefined) return true;
  if (value === null) return !!spec.nullable;
  switch (spec.type) {
    case 'string':
      return typeof value === 'string';
    case 'enum':
      return spec.values.includes(value);
    case 'object':
      return typeof value === 'object';
    default:
      return true;
  }
}

/**
 * Validador genérico: percorre `descriptor.fields` (tipo + obrigatoriedade
 * incondicional) e `descriptor.invariants` (obrigatoriedade condicional) —
 * nenhum `if` por campo, o mesmo laço serve `Persona` e `RoleSpec`. Fail-loud
 * citando o(s) campo(s) faltante(s)/inválido(s) + o papel.
 *
 * @param {Descriptor} descriptor
 * @param {object} value
 * @param {{ role: string }} ctx
 * @throws {Error} se algum campo obrigatório faltar, algum invariante não for
 *   satisfeito, ou algum campo presente tiver tipo inválido
 */
export function validate(descriptor, value, { role }) {
  const missing = [];
  const invalidTypes = [];

  for (const [field, spec] of Object.entries(descriptor.fields)) {
    const fieldValue = value?.[field];
    if (spec.required && !isPresent(fieldValue)) {
      missing.push(field);
      continue;
    }
    if (!typeOk(spec, fieldValue)) {
      invalidTypes.push(field);
    }
  }

  for (const invariant of descriptor.invariants ?? []) {
    const condValue = value?.[invariant.when.field];
    const condMet = Object.prototype.hasOwnProperty.call(invariant.when, 'equals')
      ? condValue === invariant.when.equals
      : isPresent(condValue);
    if (!condMet) continue;
    for (const required of invariant.requires) {
      if (!isPresent(value?.[required]) && !missing.includes(required)) {
        missing.push(required);
      }
    }
  }

  if (missing.length === 0 && invalidTypes.length === 0) return;

  if (missing.length > 0 && invalidTypes.length === 0 && descriptor.formatError) {
    throw new Error(descriptor.formatError(role, missing));
  }

  const parts = [];
  if (missing.length > 0) parts.push(`faltam: ${missing.join(', ')}`);
  if (invalidTypes.length > 0) parts.push(`tipo inválido: ${invalidTypes.join(', ')}`);
  throw new Error(`${descriptor.typeName} "${role}" — ${parts.join('; ')}`);
}

/**
 * @param {string} role
 * @param {object} persona
 * @throws {Error} ver `PERSONA_DESCRIPTOR` (name obrigatório; tokenEnv exige githubLogin)
 */
export function validatePersona(role, persona) {
  validate(PERSONA_DESCRIPTOR, persona, { role });
}

/**
 * @param {string} role
 * @param {object} spec
 * @throws {Error} ver `ROLE_SPEC_DESCRIPTOR` (kind ∈ llm|gate|human; llm exige
 *   claudeAgent + model)
 */
export function validateRoleSpec(role, spec) {
  validate(ROLE_SPEC_DESCRIPTOR, spec, { role });
}

/**
 * Deriva o modo `light|full` de uma persona a partir da presença de `tokenEnv`:
 * `full` = conta própria (posta com token dedicado, atômico com `githubLogin`);
 * `light` = assina pelo nome, posta com a sessão `gh auth` do dono.
 * @param {object} persona
 * @returns {'light'|'full'}
 */
export function personaMode(persona) {
  return isPresent(persona?.tokenEnv) ? 'full' : 'light';
}
