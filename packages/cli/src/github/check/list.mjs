/**
 * github/check/list.mjs — Lista itens do projeto GitHub Projects
 *
 * Comando: prismanage github check list
 *          prismanage github check list --status "In Progress"
 *          prismanage github check list --all
 *          prismanage github check list --json
 *
 * Flags:
 *   --status, -s  Filtrar por status (default: "In Progress")
 *   --all, -a     Mostrar todos os itens sem filtro de status
 *
 * Read-only — só consulta, não modifica nada.
 */

import { requireToken, listProjectItems } from '../lib/github.mjs';
import { PROJECT_NUMBER } from '../lib/config.mjs';
import { normalizeStatus } from '../lib/sync-helpers.mjs';

const STATUS_ORDER = { 'In Progress': 1, Review: 2, Backlog: 3, Done: 4 };

export default {
  name: 'github-check-list',
  description: 'Lista itens do GitHub Projects (default: In Progress)',
  severity: 'warn',
  when: ['manual'],
  supports_dry_run: false, // read-only — dry-run não se aplica

  async run(ctx) {
    const { log, args } = ctx;
    const { flags } = args;

    const statusFilter = flags.status ?? flags.s ?? 'In Progress';
    const showAll      = flags.all    ?? flags.a ?? false;

    // Verificar autenticação
    const auth = requireToken();
    if (!auth.ok) {
      return { ok: false, message: auth.error, fix_hint: 'Execute: gh auth login' };
    }

    log.info(`Buscando itens do projeto #${PROJECT_NUMBER}...`);

    let allItems;
    try {
      allItems = listProjectItems();
    } catch (err) {
      return {
        ok: false,
        message: `Falha ao consultar projeto: ${err.message}`,
        fix_hint: 'Verifique autenticação: gh auth status',
      };
    }

    const normalizedFilter = normalizeStatus(statusFilter);
    const filtered = showAll
      ? allItems
      : allItems.filter(i => normalizeStatus(i.status) === normalizedFilter);

    if (filtered.length === 0) {
      const available = [...new Set(allItems.map(i => i.status))].filter(Boolean);
      return {
        ok: true,
        message: showAll
          ? 'Nenhum item encontrado no projeto'
          : `Nenhum item em "${statusFilter}"`,
        details: available.length
          ? [`Status disponíveis: ${available.join(', ')}`]
          : [],
      };
    }

    // Ordenar por prioridade de status
    const sorted = [...filtered].sort((a, b) => {
      const oa = STATUS_ORDER[a.status] ?? 99;
      const ob = STATUS_ORDER[b.status] ?? 99;
      if (oa !== ob) return oa - ob;
      return a.title.localeCompare(b.title);
    });

    // Formatar como linhas de tabela para details[]
    const lines = sorted.map(item => {
      const num   = item.number.padEnd(8);
      const st    = item.status.padEnd(14);
      const title = item.title.length > 50
        ? item.title.substring(0, 47) + '...'
        : item.title;
      return `${num} ${st} ${title}`;
    });

    const header = `${'#'.padEnd(8)} ${'Status'.padEnd(14)} Título`;
    const sep    = `${'-'.repeat(8)} ${'-'.repeat(14)} ${'-'.repeat(50)}`;

    return {
      ok: true,
      message: showAll
        ? `${sorted.length} item(s) no projeto`
        : `${sorted.length} item(s) em "${statusFilter}"`,
      details: [header, sep, ...lines],
    };
  },
};
