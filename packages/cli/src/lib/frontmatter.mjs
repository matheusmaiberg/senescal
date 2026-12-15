/**
 * lib/frontmatter.mjs — Parser de frontmatter markdown compartilhado (DRY).
 *
 * Fonte única de parsing de frontmatter no formato usado pelos resources do
 * Claude Code (agents/personas) e instructions de workflow. Substitui o
 * parser local de `.claude/workflows/lib/instructions.mjs` e o parser local
 * de `setup/lib/claude-index.mjs` (em follow-up) — DRY absoluto.
 *
 * Suporte:
 *   - scalar simples (key: value)
 *   - multi-line com `|` (key: |\n  linha1\n  linha2) — usado em personas
 *     para description longa
 *   - array JSON-like (key: ["a", "b", "c"]) — usado em personas (tools)
 *   - array implícito com vírgula (key: a, b, c) — compat instructions
 *   - valores literais: true/false/null/number (coerção automática)
 *   - strings quoted (simples ou duplas) — strip as aspas
 *   - comentários no frontmatter (linhas com `#`) — ignorados
 *   - dotted keys (vars.required) — NÃO são expandidos aqui (ver
 *     expandDottedKeys(), chamado por parseInstruction())
 *
 * Formato do .md:
 *   ---
 *   name: github-implementor
 *   description: |
 *     Subagente que implementa...
 *     (multi-line)
 *   color: {{AGENT_COLOR}}
 *   tools: ["Read", "Write", "Edit", "Bash", "Glob", "Grep"]
 *   ---
 *   <corpo em markdown>
 */

const FM_DELIM = /^---\s*$/m;

/**
 * Parseia um valor literal do frontmatter. Coerção:
 *   - 'true'/'false' → boolean
 *   - 'null' → null
 *   - integer (ex.: '42', '-1') → number
 *   - array JSON (ex.: '["a", "b"]') → array (com aspas preservadas)
 *   - array implícito com vírgula (ex.: 'a, b, c') → array
 *   - strings quoted ("..." ou '...') → string sem aspas
 *   - demais → string literal
 */
export function parseValue(raw, _sourceName) {
  if (raw === 'true') return true;
  if (raw === 'false') return false;
  if (raw === 'null') return null;
  if (/^-?\d+$/.test(raw)) return parseInt(raw, 10);
  // Array JSON explícito: ["a", "b", "c"] (aspas opcionais nos itens)
  if (raw.startsWith('[') && raw.endsWith(']')) {
    const inner = raw.slice(1, -1).trim();
    if (inner === '') return [];
    // Tenta JSON.parse primeiro (suporta aspas duplas corretamente)
    try {
      const parsed = JSON.parse(inner);
      if (Array.isArray(parsed)) return parsed;
    } catch {
      // fallback: split por vírgula (compat c/ arrays sem aspas)
      return inner.split(',').map(s => s.trim().replace(/^["']|["']$/g, '')).filter(Boolean);
    }
  }
  // Strings quoted
  if ((raw.startsWith('"') && raw.endsWith('"')) ||
      (raw.startsWith("'") && raw.endsWith("'"))) {
    return raw.slice(1, -1);
  }
  // Array implícito (compat instructions): vírgula em scalar não-quoted
  if (raw.includes(',')) {
    return raw.split(',').map(s => s.trim()).filter(Boolean);
  }
  return raw;
}

/**
 * Expande dotted keys do meta para objetos aninhados.
 * Ex.: { 'vars.required': 'task' } → { vars: { required: 'task' } }
 *
 * Isolado como função exportada pra que parseInstruction() (instructions.mjs)
 * possa compor: parseFrontmatter() → expandDottedKeys().
 *
 * Throw se houver conflito de tipo (ex.: `a: 1` seguido de `a.b: 2`).
 */
export function expandDottedKeys(flat, sourceName = '<anon>') {
  const meta = {};
  for (const [key, value] of Object.entries(flat)) {
    const segments = key.split('.');
    let target = meta;
    for (let i = 0; i < segments.length - 1; i++) {
      const seg = segments[i];
      if (target[seg] == null) target[seg] = {};
      else if (typeof target[seg] !== 'object' || Array.isArray(target[seg])) {
        throw new Error(
          `frontmatter "${sourceName}": conflito de tipo em "${seg}" (já definido como não-objeto)`,
        );
      }
      target = target[seg];
    }
    target[segments[segments.length - 1]] = value;
  }
  return meta;
}

/**
 * Parseia um .md com frontmatter. Retorna { meta, body }.
 * Throw se o frontmatter estiver mal-formado (sem delimitador ---).
 *
 * NÃO expande dotted keys — isso é específico de instructions. Callers que
 * precisarem (parseInstruction) chamam expandDottedKeys() sobre o meta.
 */
export function parseFrontmatter(raw, sourceName = '<anon>') {
  if (typeof raw !== 'string') {
    throw new TypeError(`parseFrontmatter: raw deve ser string (${sourceName})`);
  }
  const parts = raw.split(FM_DELIM);
  // Esperamos [ '', <frontmatter>, <body...> ] (ou mais partes se body tiver `---`)
  if (parts.length < 3 || parts[0].trim() !== '') {
    throw new Error(`frontmatter "${sourceName}": inválido (espera --- no início)`);
  }
  const fmRaw = parts[1];
  // Se o body tiver `---` (ex.: <hr> em markdown), juntamos de volta
  const body = parts.slice(2).join('---\n').replace(/^\n/, '');

  const meta = {};
  const lines = fmRaw.split('\n');
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    const trimmed = line.trim();
    i++;

    if (!trimmed || trimmed.startsWith('#')) continue;

    const m = trimmed.match(/^([\w.]+)\s*:\s*(.*)$/);
    if (!m) {
      throw new Error(`frontmatter "${sourceName}": linha inválida: "${trimmed}"`);
    }
    const [, key, rest] = m;

    // Multi-line com `|`: acumula linhas indentadas subsequentes
    if (rest.trim() === '|') {
      const collected = [];
      let baseIndent = null;
      while (i < lines.length) {
        const l = lines[i];
        if (l.trim() === '') {
          collected.push('');
          i++;
          continue;
        }
        const sp = l.match(/^(\s*)/)[1].length;
        if (baseIndent === null) baseIndent = sp;
        if (sp < baseIndent) break;
        collected.push(l.slice(baseIndent));
        i++;
      }
      meta[key] = collected.join('\n').trim();
      continue;
    }

    meta[key] = parseValue(rest.trim(), sourceName);
  }

  return { meta, body };
}
