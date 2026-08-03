/**
 * lib/personas-resolver.mjs — Aplica extends entre personas em memória (puro).
 *
 * Recebe persona bruta + mapa de bases já carregadas, retorna persona
 * resolvida (meta/body finais, prontos pra gravar). Sem I/O — toda a lógica
 * de merge é determinística e testável isoladamente.
 *
 * Algoritmo de merge conforme ADR 0001 (docs/adr/0001-personas-extends.md):
 *   - tools: union (base define mínimo, concreta expande, nunca restringe)
 *   - description/color/name: override (concreta vence)
 *   - body: prepend (base primeiro, concreta complementa)
 *   - extends: não propaga pro output
 *   - demais campos do frontmatter: override (concreta vence)
 */

/**
 * Union de arrays: preserva ordem (base primeiro, concreta depois nos itens
 * novos), sem duplicatas. Itens não-array são normalizados pra array.
 */
export function unionArrays(a, b) {
  const arrA = Array.isArray(a) ? a : (a == null ? [] : [a]);
  const arrB = Array.isArray(b) ? b : (b == null ? [] : [b]);
  const seen = new Set();
  const out = [];
  for (const item of arrA) {
    if (!seen.has(item)) { seen.add(item); out.push(item); }
  }
  for (const item of arrB) {
    if (!seen.has(item)) { seen.add(item); out.push(item); }
  }
  return out;
}

/**
 * Detecta ciclo na cadeia de extends.
 * Retorna array do ciclo (ex.: ["a", "b", "a"]) ou null se acyclic.
 *
 * `persona` é a persona concreta com `extends`. `bases` é Map<name, persona>.
 * A persona concreta pode ser incluída no grafo (se uma base extends outra
 * persona concreta — o que violaria profundidade máx 1, mas o detector pega).
 */
export function detectCycle(persona, bases) {
  const visited = new Set();
  const stack = [];
  let current = persona;
  while (current?.meta?.extends) {
    const next = current.meta.extends;
    if (visited.has(next)) {
      // Fecha o ciclo no ponto de encontro
      const cycleStart = stack.indexOf(next);
      return [...stack.slice(cycleStart), next];
    }
    visited.add(next);
    stack.push(next);
    current = bases.get(next);
    if (!current) return null; // base inexistente — não é ciclo, é erro de load
  }
  return null;
}

/**
 * Resolve uma persona concreta aplicando extends sobre a base.
 *
 * @param {{ meta: object, body: string }} persona — persona concreta (com `extends` no meta)
 * @param {Map<string, { meta: object, body: string }>} bases — bases já carregadas
 * @returns {{ meta: object, body: string }} persona resolvida (meta/body finais)
 * @throws se extends formar ciclo ou apontar pra base inexistente
 */
export function resolvePersona(persona, bases) {
  // Persona sem extends: retornar como está (compat retro)
  if (!persona.meta.extends) {
    return {
      meta: { ...persona.meta },
      body: persona.body,
    };
  }

  const baseName = persona.meta.extends;
  const base = bases.get(baseName);
  if (!base) {
    throw new Error(`persona "${persona.meta.name}": extends base inexistente "${baseName}"`);
  }

  // Detecção de ciclo (defensiva — o loader já valida profundidade máx 1,
  // mas o resolver é puro e pode ser usado fora do loader)
  const cycle = detectCycle(persona, bases);
  if (cycle) {
    throw new Error(`persona "${persona.meta.name}": ciclo de extends detectado: ${cycle.join(' → ')}`);
  }

  // Merge conforme ADR 0001
  const mergedMeta = {
    ...base.meta,
    ...persona.meta,
    // tools: union (não override)
    tools: unionArrays(base.meta.tools, persona.meta.tools),
    // extends não propaga pro output
    extends: undefined,
  };
  // Remove chave `extends` do objeto final (em vez de undefined explícito)
  delete mergedMeta.extends;

  // body: prepend (base primeiro)
  const baseBody = (base.body || '').replace(/\s+$/, '');
  const concreteBody = (persona.body || '').replace(/^\s+/, '');
  const mergedBody = baseBody && concreteBody
    ? `${baseBody}\n\n${concreteBody}`
    : (baseBody || concreteBody);

  return { meta: mergedMeta, body: mergedBody };
}
