/**
 * github/check/milestone.mjs — Verifica se a branch/issue tem milestone válido
 *
 * Comando: prismanage github check milestone
 *          prismanage github check milestone --issue N
 *
 * Flags:
 *   --issue N   Número da issue a verificar (default: detecta pelo nome da branch)
 *
 * Comportamento:
 *   - Retorna ok=false se sem milestone ou milestone fechado
 *   - severity: 'error', when: ['manual', 'ci']
 *   - Não bloqueia por padrão — só bloqueia se REQUIRE_MILESTONE=true
 *
 * Read-only — não modifica nada.
 */

import { requireToken } from '../lib/github.mjs';
import { REQUIRE_MILESTONE, REPO_OWNER, REPO_NAME } from '../lib/config.mjs';
import { ghCli, getCurrentBranch } from '../lib/sh.mjs';

export default {
  name: 'github-check-milestone',
  description: 'Verifica se a issue da branch atual tem milestone válido (aberto)',
  severity: 'error',
  when: ['manual', 'ci'],
  supports_dry_run: false, // read-only — dry-run não se aplica

  async run({ log, paths, args }) {
    const { flags } = args;

    const auth = requireToken();
    if (!auth.ok) {
      return { ok: false, message: auth.error, fix_hint: 'Execute: gh auth login' };
    }

    // Determinar número da issue
    let issueNumber = flags.issue ?? flags.i ?? null;

    if (!issueNumber) {
      // Detectar pelo nome da branch
      const branch = getCurrentBranch(paths.root);
      const match = branch.match(/[/-](\d{2,})/);
      if (match) {
        issueNumber = Number(match[1]);
      }
    } else {
      issueNumber = Number(issueNumber);
    }

    if (!issueNumber) {
      const msg = 'Não foi possível detectar número da issue a partir da branch';
      if (REQUIRE_MILESTONE) {
        return {
          ok: false,
          message: msg,
          fix_hint: 'Use --issue N ou certifique-se de que a branch contém o número da issue',
        };
      }
      // Sem REQUIRE_MILESTONE, apenas avisa
      return {
        ok: true,
        message: `${msg} (REQUIRE_MILESTONE=false, ignorando)`,
      };
    }

    log.info(`Verificando milestone da issue #${issueNumber}...`);

    let issue;
    try {
      const raw = ghCli([
        'api',
        `repos/${REPO_OWNER}/${REPO_NAME}/issues/${issueNumber}`,
      ]);
      issue = JSON.parse(raw);
    } catch (err) {
      const msg = `Falha ao consultar issue #${issueNumber}: ${err.message}`;
      if (REQUIRE_MILESTONE) {
        return { ok: false, message: msg, fix_hint: 'Verifique autenticação: gh auth status' };
      }
      return { ok: true, message: `${msg} (REQUIRE_MILESTONE=false, ignorando)` };
    }

    const milestone = issue.milestone;

    if (!milestone) {
      const msg = `Issue #${issueNumber} não tem milestone atribuído`;
      const hint = 'Atribua um milestone: prismanage github sync milestone <nome>; depois atualize a issue manualmente ou via PATCH';
      if (REQUIRE_MILESTONE) {
        return { ok: false, message: msg, fix_hint: hint };
      }
      return {
        ok: true,
        message: `${msg} (REQUIRE_MILESTONE=false, ok)`,
        details: [hint],
      };
    }

    if (milestone.state !== 'open') {
      const msg = `Issue #${issueNumber} tem milestone fechado: #${milestone.number} "${milestone.title}"`;
      const hint = `Reabra o milestone no GitHub ou crie um novo: prismanage github sync milestone <nome>`;
      if (REQUIRE_MILESTONE) {
        return { ok: false, message: msg, fix_hint: hint };
      }
      return {
        ok: true,
        message: `${msg} (REQUIRE_MILESTONE=false, ok)`,
        details: [hint],
      };
    }

    const open   = milestone.open_issues   ?? 0;
    const closed = milestone.closed_issues ?? 0;
    const total  = open + closed;
    const pct    = total > 0 ? Math.round((closed / total) * 100) : 0;
    const progress = total > 0 ? `${pct}% (${closed}/${total})` : 'sem issues';

    return {
      ok: true,
      message: `Issue #${issueNumber} — milestone #${milestone.number} "${milestone.title}" (open) — ${progress}`,
      details: [
        `Milestone: #${milestone.number} "${milestone.title}"`,
        `Estado: ${milestone.state}`,
        `Progresso: ${progress}`,
      ],
    };
  },
};
