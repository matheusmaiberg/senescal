/**
 * lib/roles.mjs — Registro unificado de RoleSpec por papel (fonte única, TG-01).
 *
 * Declara UM RoleSpec por papel (DEFAULT_ROLE_SPECS), unificando os 3
 * registries frozen hoje divergentes:
 *   - lib/roster.mjs        → color, claudeAgent, kind (6 papéis, sem humano)
 *   - github/lib/actors.mjs → model (5 papéis + humano, sem test-author/quality-gate)
 *   - lib/context/render.mjs→ view {order, tail} (5 papéis + humano)
 *
 * Aditivo: coexiste com os 3 frozen objects acima (só substituídos no TG-03 —
 * ver docs/especificacoes/personas-registry). Nenhum consumidor é migrado
 * aqui. `model` reflete o `actors.mjs` PÓS-#182 (commit 9dba3e4): nenhum
 * papel pina modelo — `null` explícito para os papéis que existem em ACTORS
 * hoje, ausente (`undefined`) para os que nunca existiram lá
 * (`test-author`, `quality-gate`). Nunca reintroduza `fable`/`sonnet`/`opus`
 * como literal fixo aqui.
 *
 * Camada 0: sem imports internos — `cfg` é sempre injetado pelo chamador
 * (nunca lido daqui via loadManageConfig; importável sem config carregado).
 */

/**
 * @typedef {object} RoleView
 * @property {string[]} order - seções incluídas, na ordem de render
 * @property {Record<string, number>} tail - por seção, manter só os K itens mais recentes
 */

/**
 * @typedef {object} RoleSpec
 * @property {string} [color] - cor do chip no frontmatter do agent .md (ausente p/ humano)
 * @property {string|null} claudeAgent - basename do .md de spawn (null = sem subagente, gate/human)
 * @property {'llm'|'gate'|'human'} kind - llm: subagente Claude Code; gate: nó determinístico; human: ação humana
 * @property {string|null} [model] - rótulo de modelo (ausente = papel fora de ACTORS hoje; `null` = papel
 *   presente em ACTORS pós-#182, sem pin — herda o modelo da sessão)
 * @property {RoleView} [view] - recorte de ContextPacket (ausente = fallback DEFAULT_VIEW)
 */

/** @type {Readonly<Record<string, Readonly<RoleSpec>>>} */
export const DEFAULT_ROLE_SPECS = Object.freeze({
  'orquestrador': Object.freeze({
    color: 'blue',
    claudeAgent: 'prismanage-orchestrator',
    kind: 'llm',
    model: null,
    view: Object.freeze({ order: Object.freeze(['journal', 'reviews', 'body']), tail: Object.freeze({}) }),
  }),
  'spec-planner': Object.freeze({
    color: 'cyan',
    claudeAgent: 'spec-planner',
    kind: 'llm',
    model: null,
    view: Object.freeze({ order: Object.freeze(['body', 'spec', 'journal', 'reviews']), tail: Object.freeze({}) }),
  }),
  'test-author': Object.freeze({
    color: 'orange',
    claudeAgent: 'test-author',
    kind: 'llm',
    // model ausente: papel nunca existiu em ACTORS.
  }),
  'implementor': Object.freeze({
    color: 'purple',
    claudeAgent: 'github-implementor',
    kind: 'llm',
    model: null,
    view: Object.freeze({ order: Object.freeze(['body', 'spec', 'reviews', 'journal']), tail: Object.freeze({ reviews: 1, journal: 5 }) }),
  }),
  'pr-reviewer': Object.freeze({
    color: 'red',
    claudeAgent: 'pr-reviewer',
    kind: 'llm',
    model: null,
    view: Object.freeze({ order: Object.freeze(['body', 'spec', 'reviews', 'journal']), tail: Object.freeze({ journal: 3 }) }),
  }),
  'quality-gate': Object.freeze({
    color: 'green',
    claudeAgent: null,
    kind: 'gate',
    // model ausente: papel nunca existiu em ACTORS.
  }),
  'humano': Object.freeze({
    // color ausente: papel não existe em ROSTER.
    claudeAgent: null,
    kind: 'human',
    model: null,
    view: Object.freeze({ order: Object.freeze(['body', 'journal', 'reviews', 'spec']), tail: Object.freeze({}) }),
  }),
});

/** View de papel sem recorte próprio (fallback). ≡ ROLE_VIEWS.humano de context/render.mjs. */
export const DEFAULT_VIEW = DEFAULT_ROLE_SPECS.humano.view;

// ─── resolveRoles ───────────────────────────────────────────────────────────

/**
 * Deep-merge de um único campo de override sobre o RoleSpec base. `view` é
 * mesclado recursivamente (order substitui, tail mescla por chave); os demais
 * campos são substituição direta.
 * @param {Readonly<RoleSpec>} [base]
 * @param {Readonly<RoleSpec>} override
 * @returns {RoleSpec}
 */
function mergeRoleSpec(base, override) {
  const merged = { ...(base ?? {}) };
  for (const [field, value] of Object.entries(override)) {
    if (field === 'view' && value && typeof value === 'object') {
      const baseView = base?.view ?? {};
      merged.view = {
        order: value.order ?? baseView.order,
        tail: { ...(baseView.tail ?? {}), ...(value.tail ?? {}) },
      };
    } else {
      merged[field] = value;
    }
  }
  return merged;
}

/** @type {WeakMap<object, Readonly<Record<string, Readonly<RoleSpec>>>>} */
const _resolveCache = new WeakMap();

/**
 * Mapa de RoleSpec efetivo: DEFAULT_ROLE_SPECS mesclado (deep merge por
 * papel/campo) com `cfg?.agents?.roles`. Papéis novos do config são
 * adicionados. Memoizado por referência de `cfg` — mesma instância de cfg
 * (ex.: retorno cacheado de loadManageConfig()) não recomputa o merge.
 *
 * @param {{ agents?: { roles?: Record<string, Partial<RoleSpec>> } }} [cfg]
 * @returns {Readonly<Record<string, Readonly<RoleSpec>>>}
 */
export function resolveRoles(cfg) {
  if (cfg == null) return DEFAULT_ROLE_SPECS;

  const cached = _resolveCache.get(cfg);
  if (cached) return cached;

  const overrides = cfg?.agents?.roles ?? {};
  const roles = new Set([...Object.keys(DEFAULT_ROLE_SPECS), ...Object.keys(overrides)]);

  const merged = {};
  for (const role of roles) {
    const base = DEFAULT_ROLE_SPECS[role];
    const override = overrides[role];
    merged[role] = Object.freeze(override ? mergeRoleSpec(base, override) : base);
  }

  const result = Object.freeze(merged);
  _resolveCache.set(cfg, result);
  return result;
}

/**
 * @param {string} role
 * @param {{ agents?: { roles?: Record<string, Partial<RoleSpec>> } }} [cfg]
 * @returns {Readonly<RoleSpec>|undefined}
 */
export function getRoleSpec(role, cfg) {
  return resolveRoles(cfg)[role];
}

/**
 * Lista canônica de papéis conhecidos — fonte única que substitui
 * `new Set([...Object.keys(personas), ...Object.keys(actors), ...Object.keys(ROSTER)])`
 * (agent/check/roster.mjs:27).
 * @param {{ agents?: { roles?: Record<string, Partial<RoleSpec>> } }} [cfg]
 * @returns {string[]}
 */
export function allRoles(cfg) {
  return Object.keys(resolveRoles(cfg));
}

// ─── project ──────────────────────────────────────────────────────────────

/**
 * Projeta cada RoleSpec do mapa `specs` para só os campos em `fields`
 * (campos ausentes no spec são omitidos, não viram `undefined` explícito).
 * Utilidade pura — NÃO usada aqui para redefinir ROSTER/ACTORS/ROLE_VIEWS
 * (isso é TG-03).
 *
 * @param {Readonly<Record<string, Readonly<RoleSpec>>>} specs
 * @param {string[]} fields
 * @returns {Record<string, Partial<RoleSpec>>}
 */
export function project(specs, fields) {
  const out = {};
  for (const [role, spec] of Object.entries(specs)) {
    const picked = {};
    for (const field of fields) {
      if (Object.prototype.hasOwnProperty.call(spec, field)) {
        picked[field] = spec[field];
      }
    }
    out[role] = picked;
  }
  return out;
}

/**
 * Como `project()`, mas mantém só os papéis cuja projeção tem TODOS os campos
 * de `fields` presentes — papel com algum campo ausente é OMITIDO do
 * resultado. Fonte única do invariante "projeção completa" reutilizado por
 * `lib/roster.mjs`, `github/lib/actors.mjs` e `lib/context/render.mjs`
 * (TG-03) para reproduzir a divergência de membership dos 3 frozen objects
 * pré-refactor (ex.: `humano` sem `color` fica fora de ROSTER;
 * `test-author`/`quality-gate` sem `model` ficam fora de ACTORS).
 *
 * @param {Readonly<Record<string, Readonly<RoleSpec>>>} specs
 * @param {string[]} fields
 * @returns {Record<string, Record<string, unknown>>}
 */
export function projectComplete(specs, fields) {
  const projected = project(specs, fields);
  const out = {};
  for (const [role, picked] of Object.entries(projected)) {
    if (fields.every((field) => Object.prototype.hasOwnProperty.call(picked, field))) {
      out[role] = picked;
    }
  }
  return out;
}
