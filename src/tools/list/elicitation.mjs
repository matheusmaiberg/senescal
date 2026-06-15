/**
 * tools/list/elicitation.mjs
 *
 * Lista métodos de elicitação disponíveis no catálogo.
 *
 * Comando: prismanage tools list elicitation
 *          prismanage tools list elicitation --category <cat>
 *          prismanage tools list elicitation --context <ctx>
 *
 * severity: 'info'
 * when: ['manual']
 */

import { METHODS, listCategories, listContexts, listByCategory, listByContext } from '#lib/elicitation';

const CATEGORY_LABELS = {
  reflexivo:   '🔵 Reflexivos',
  estrutural:  '🟣 Estruturais',
  risco:       '🔴 Risco',
  exploracao:  '🟢 Exploração Criativa',
  colaboracao: '🟡 Colaboração Multi-Persona',
  avancado:    '⚪ Avançados',
  jogo:        '🎮 Jogos',
  aprendizado: '📚 Aprendizado',
};

export default {
  name: 'tools-list-elicitation',
  description: 'Lista os métodos de elicitação disponíveis no catálogo',
  severity: 'info',
  when: ['manual'],

  async run({ args }) {
    const category = args.flags?.category || args.flags?.c;
    const context  = args.flags?.context  || args.flags?.ctx;
    const verbose  = args.flags?.verbose  || args.flags?.v;

    // ── filtrar ──────────────────────────────────────────────────────────────────
    let methods = Object.entries(METHODS).map(([key, m]) => ({ key, ...m }));

    if (category) {
      methods = listByCategory(category).map(m => ({ ...m, filteredBy: 'category' }));
      if (methods.length === 0) {
        const cats = listCategories().join(', ');
        return {
          ok: false,
          message: `Categoria "${category}" não encontrada`,
          fix_hint: `Categorias válidas: ${cats}`,
        };
      }
    }

    if (context) {
      methods = listByContext(context).map(m => ({ ...m, filteredBy: 'context' }));
      if (methods.length === 0) {
        const ctxs = listContexts().join(', ');
        return {
          ok: false,
          message: `Contexto "${context}" não encontrado`,
          fix_hint: `Contextos válidos: ${ctxs}`,
        };
      }
    }

    // ── agrupar e renderizar ─────────────────────────────────────────────────────
    const byCat = {};
    for (const m of methods) {
      const label = CATEGORY_LABELS[m.category] || m.category;
      byCat[label] = byCat[label] || [];
      byCat[label].push(m);
    }

    const lines = [];
    for (const [label, items] of Object.entries(byCat)) {
      lines.push(`${label} (${items.length}):`);
      for (const m of items) {
        if (verbose) {
          lines.push(`  • ${m.short}`);
          lines.push(`    ${m.long}`);
          lines.push(`    Contextos: ${m.contexts.join(', ')}`);
          lines.push('');
        } else {
          lines.push(`  • ${m.short} — ${m.contexts.slice(0, 3).join(', ')}${m.contexts.length > 3 ? '...' : ''}`);
        }
      }
      if (!verbose) lines.push('');
    }

    const total = Object.keys(METHODS).length;
    const shown = methods.length;

    return {
      ok: true,
      message: shown === total
        ? `${total} métodos de elicitação disponíveis`
        : `${shown} de ${total} métodos (filtrado)`,
      details: lines,
    };
  },
};
