/**
 * github/check/reviews.mjs — Review comments do PR da branch atual ou de um PR específico
 *
 * Comando: prismanage github check reviews
 *          prismanage github check reviews --pr=187
 *          prismanage github check reviews --verbose
 *          prismanage github check reviews --pr=187 --verbose
 *
 * --pr=N   busca reviews de um PR específico pelo número (ignora branch atual)
 * --verbose adiciona comentários inline (review threads de código)
 *
 * Read-only — não modifica nada.
 */

import { REPO_OWNER, REPO_NAME } from '../lib/config.mjs';
import { requireToken } from '../lib/github.mjs';
import { getCurrentBranch } from '../lib/sh.mjs';
import { execRESTAsync } from '../lib/transport/graphql.mjs';

// ─── helpers ─────────────────────────────────────────────────────────────────

function formatAuthor(login = '') {
  return login.replace('[bot]', '').replace(/\[.+\]/, '').trim() || 'unknown';
}

const STATE_ICON = {
  APPROVED: '✓ APPROVED',
  CHANGES_REQUESTED: '✗ CHANGES',
  COMMENTED: '· COMMENT ',
  DISMISSED: null,
  PENDING: null,
};

// ─── plugin ───────────────────────────────────────────────────────────────────

export default {
  name: 'github-check-reviews',
  description: 'Mostra reviews e comentários do PR aberto na branch atual',
  severity: 'warn',
  when: ['manual'],
  supports_dry_run: false, // read-only — dry-run não se aplica

  async run(ctx) {
    const { log, paths, args } = ctx;
    const verbose = !!(args.flags.verbose ?? args.flags.v);

    const auth = requireToken();
    if (!auth.ok) {
      return { ok: false, message: auth.error, fix_hint: 'Execute: gh auth login' };
    }

    // --pr=N pula a busca por branch e vai direto ao número
    const prFlag = args.flags.pr ?? args.flags.p;
    const prNumber = prFlag ? parseInt(prFlag, 10) : null;

    let pr;

    if (prNumber) {
      // Busca direta por número via REST (zero spawn)
      log.info(`Buscando PR #${prNumber}...`);
      try {
        const data = await execRESTAsync(`/repos/${REPO_OWNER}/${REPO_NAME}/pulls/${prNumber}`);
        // execRESTAsync retorna array; pull individual é objeto único empacotado no array
        const raw = Array.isArray(data) ? data[0] : data;
        if (!raw || !raw.number) {
          return { ok: false, message: `PR #${prNumber} não encontrado`, fix_hint: `Verifique: gh pr view ${prNumber}` };
        }
        pr = { number: raw.number, title: raw.title, url: raw.html_url };
      } catch {
        return { ok: false, message: `PR #${prNumber} não encontrado`, fix_hint: `Verifique: gh pr view ${prNumber}` };
      }
    } else {
      // Busca pelo PR aberto da branch atual via REST (zero spawn)
      const branch = getCurrentBranch(paths.root);
      try {
        const prs = await execRESTAsync(
          `/repos/${REPO_OWNER}/${REPO_NAME}/pulls?head=${REPO_OWNER}:${encodeURIComponent(branch)}&state=open&per_page=10`
        );
        if (!prs.length) {
          return { ok: true, message: `Branch "${branch}" sem PR aberto` };
        }
        const raw = prs[0];
        pr = { number: raw.number, title: raw.title, url: raw.html_url };
      } catch {
        return { ok: false, message: 'Falha ao consultar PRs', fix_hint: 'Verifique: gh auth status' };
      }
    }

    log.info(`Buscando reviews do PR #${pr.number}...`);

    // 2. Reviews + comments em paralelo via REST (zero spawn)
    // REST /pulls/{n}/reviews  → [{ state, body, submitted_at, user: { login } }]
    // REST /issues/{n}/comments → [{ body, user: { login } }]
    let rawReviews = [];
    let rawComments = [];
    try {
      [rawReviews, rawComments] = await Promise.all([
        execRESTAsync(`/repos/${REPO_OWNER}/${REPO_NAME}/pulls/${pr.number}/reviews`),
        execRESTAsync(`/repos/${REPO_OWNER}/${REPO_NAME}/issues/${pr.number}/comments`),
      ]);
    } catch {
      return { ok: false, message: `Falha ao buscar reviews do PR #${pr.number}` };
    }

    // REST usa user.login; normaliza para o shape de exibição (author.login compatível)
    const reviews = rawReviews
      .map(r => ({ state: r.state, body: r.body, submittedAt: r.submitted_at, author: { login: r.user?.login ?? '' } }))
      .filter(r => STATE_ICON[r.state] !== null && r.body?.trim())
      .sort((a, b) => new Date(a.submittedAt) - new Date(b.submittedAt));

    const prComments = rawComments
      .map(c => ({ body: c.body, author: { login: c.user?.login ?? '' } }))
      .filter(c => c.body?.trim());

    // 3. Comentários inline de código (só em --verbose) via REST (zero spawn)
    let inlineComments = [];
    if (verbose) {
      try {
        const raw = await execRESTAsync(
          `/repos/${REPO_OWNER}/${REPO_NAME}/pulls/${pr.number}/comments`
        );
        inlineComments = raw.map(c => ({
          user: { login: c.user?.login ?? '' },
          body: c.body,
          path: c.path,
          line: c.line ?? c.original_line,
        }));
      } catch { /* best-effort */ }
    }

    const totalCount = reviews.length + prComments.length + (verbose ? inlineComments.length : 0);

    if (reviews.length === 0 && prComments.length === 0) {
      return {
        ok: true,
        message: `PR #${pr.number} sem reviews ainda`,
        details: [`PR: ${pr.url}`, `ℹ Bots como Codex podem demorar alguns minutos para revisar`],
      };
    }

    // ── Formatar linhas compactas ─────────────────────────────────────────────

    const lines = [];

    for (const r of reviews) {
      const icon  = STATE_ICON[r.state];
      const autor = formatAuthor(r.author?.login);
      lines.push(``, `[${icon}] ${autor}:`);
      for (const line of r.body.trim().split('\n')) {
        lines.push(`  ${line}`);
      }
    }

    for (const c of prComments) {
      const autor = formatAuthor(c.author?.login);
      lines.push(``, `[· DISCUSS ] ${autor}:`);
      for (const line of c.body.trim().split('\n')) {
        lines.push(`  ${line}`);
      }
    }

    if (verbose && inlineComments.length > 0) {
      lines.push('', `── Inline (${inlineComments.length}) ──`);
      for (const c of inlineComments) {
        const autor = formatAuthor(c.user?.login);
        const file  = c.path ? ` ${c.path}:${c.line ?? '?'}` : '';
        lines.push(``, `  ${autor}${file}:`);
        for (const line of c.body.trim().split('\n')) {
          lines.push(`    ${line}`);
        }
      }
    }

    return {
      ok: true,
      message: `PR #${pr.number} — ${totalCount} review(s)`,
      details: [
        `PR: ${pr.url}`,
        ...lines,
        '',
        ...(!verbose ? ['ℹ Para comentários de código inline: prismanage github check reviews --verbose'] : []),
      ],
    };
  },
};
