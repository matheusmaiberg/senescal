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

import { execSync } from 'node:child_process';
import { REPO_OWNER, REPO_NAME } from '../lib/config.mjs';
import { requireToken, getCurrentBranch } from '../lib/graphql.mjs';

// ─── helpers ─────────────────────────────────────────────────────────────────

function gh(args, timeout = 10000) {
  return execSync(`gh ${args}`, {
    encoding: 'utf-8',
    stdio: ['pipe', 'pipe', 'pipe'],
    timeout,
  }).trim();
}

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

  async run(ctx) {
    const { log, paths, args } = ctx;
    const verbose = !!(args.flags.verbose ?? args.flags.v);

    try { requireToken(); } catch (err) {
      return { ok: false, message: err.message, fix_hint: 'Execute: gh auth login' };
    }

    // --pr=N pula a busca por branch e vai direto ao número
    const prFlag = args.flags.pr ?? args.flags.p;
    const prNumber = prFlag ? parseInt(prFlag, 10) : null;

    let pr;

    if (prNumber) {
      // Busca direta por número
      log.info(`Buscando PR #${prNumber}...`);
      try {
        const data = JSON.parse(gh(`pr view ${prNumber} --json number,url,title,headRefName`));
        pr = data;
      } catch {
        return { ok: false, message: `PR #${prNumber} não encontrado`, fix_hint: `Verifique: gh pr view ${prNumber}` };
      }
    } else {
      // Busca pelo PR aberto da branch atual
      const branch = getCurrentBranch(paths.root);
      let prs;
      try {
        prs = JSON.parse(gh(`pr list --head "${branch}" --state open --json number,url,title`));
      } catch {
        return { ok: false, message: 'Falha ao consultar PRs', fix_hint: 'Verifique: gh auth status' };
      }
      if (!prs.length) {
        return { ok: true, message: `Branch "${branch}" sem PR aberto` };
      }
      pr = prs[0];
    }

    log.info(`Buscando reviews do PR #${pr.number}...`);

    // 2. Reviews (approve / request-changes / comment com corpo)
    let reviewData;
    try {
      reviewData = JSON.parse(gh(`pr view ${pr.number} --json reviews,comments`));
    } catch {
      return { ok: false, message: `Falha ao buscar reviews do PR #${pr.number}` };
    }

    const reviews = (reviewData.reviews ?? [])
      .filter(r => STATE_ICON[r.state] !== null && r.body?.trim())
      .sort((a, b) => new Date(a.submittedAt) - new Date(b.submittedAt));

    const prComments = (reviewData.comments ?? [])
      .filter(c => c.body?.trim());

    // 3. Comentários inline de código (só em --verbose)
    let inlineComments = [];
    if (verbose) {
      try {
        inlineComments = JSON.parse(
          gh(`api repos/${REPO_OWNER}/${REPO_NAME}/pulls/${pr.number}/comments --paginate`, 15000)
        );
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
