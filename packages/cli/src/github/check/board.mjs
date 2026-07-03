/**
 * github/check/board.mjs — Consulta o GitHub Projects board
 *
 * Comando: prismanage github check board
 *          prismanage github check board --filter wave3
 *          prismanage github check board --status "In Progress"
 *          prismanage github check board --all
 *          prismanage github check board --json
 *
 * Flags:
 *   --filter, -f  Filtrar por texto no título (case-insensitive)
 *   --status, -s  Filtrar por status (default: "In Progress")
 *   --all,    -a  Mostrar todos os itens sem filtro de status
 *
 * Output humano: [STATUS] #N título  (uma linha por item)
 * Output --json: array de { title, status, number }
 *
 * Read-only — não modifica nada.
 */

import { requireToken, listProjectItems } from '../lib/github.mjs';
import { normalizeStatus } from '../lib/sync-helpers.mjs';

const STATUS_ORDER = { 'In Progress': 1, Review: 2, Backlog: 3, Done: 4 };

export default {
  name: 'github-check-board',
  description: 'Consulta o GitHub Projects board com filtro opcional',
  severity: 'warn',
  when: ['manual'],
  supports_dry_run: false, // read-only — dry-run não se aplica

  async run({ log, args }) {
    const { flags } = args;

    const filter     = flags.filter ?? flags.f ?? null;
    const statusFilter = flags.status ?? flags.s ?? 'In Progress';
    const showAll    = !!(flags.all ?? flags.a);

    const auth = requireToken();
    if (!auth.ok) {
      return { ok: false, message: auth.error, fix_hint: 'Execute: gh auth login' };
    }

    log.info('Consultando board...');

    let items;
    try {
      items = listProjectItems();
    } catch (err) {
      return {
        ok: false,
        message: `Falha ao consultar board: ${err.message}`,
        fix_hint: 'Verifique autenticação: gh auth status',
      };
    }

    // Filtrar por status (normalizado: case-insensitive, ignora espaço/underscore/hífen)
    if (!showAll) {
      const normalizedFilter = normalizeStatus(statusFilter);
      items = items.filter(i => normalizeStatus(i.status) === normalizedFilter);
    }

    // Filtrar por texto
    if (filter) {
      const q = filter.toLowerCase();
      items = items.filter(i => i.title.toLowerCase().includes(q));
    }

    if (items.length === 0) {
      return {
        ok: true,
        message: filter
          ? `Nenhum item encontrado para "${filter}"`
          : `Nenhum item${showAll ? '' : ` em "${statusFilter}"`}`,
      };
    }

    // Ordenar
    items = [...items].sort((a, b) => {
      const oa = STATUS_ORDER[a.status] ?? 99;
      const ob = STATUS_ORDER[b.status] ?? 99;
      return oa !== ob ? oa - ob : a.title.localeCompare(b.title);
    });

    // Formato compacto: [STATUS] #N título
    const lines = items.map(i => {
      const raw   = String(i.number ?? '');
      const num   = raw ? `${raw.startsWith('#') ? raw : '#' + raw} ` : '';
      const label = `[${i.status ?? '?'}]`.padEnd(16);
      return `${label} ${num}${i.title}`;
    });

    return {
      ok: true,
      message: `${items.length} item(s)`,
      details: lines,
    };
  },
};
