/**
 * github/check/pr-issues.mjs — Issues vinculadas ao PR atual
 *
 * Comando: prismanage github check pr-issues
 *          prismanage github check pr-issues --pr=187
 *          prismanage github check pr-issues --json
 *
 * Flags:
 *   --pr=N   número do PR a verificar (default: PR aberto na branch atual)
 *
 * Lista issues referenciadas/fechadas pelo PR (via corpo + commits).
 * ok: false se nenhuma issue for encontrada — hint pra criar uma via
 *   `prismanage github make issue --title "..."`.
 *
 * Read-only — não modifica nada.
 */

import { execSync } from 'node:child_process';
import { requireToken, getCurrentBranch } from '../lib/graphql.mjs';

function gh(args, timeout = 10_000) {
  return execSync(`gh ${args}`, {
    encoding: 'utf-8',
    stdio: ['pipe', 'pipe', 'pipe'],
    timeout,
  }).trim();
}

/** Extrai números de issue de um texto (Closes #N, Fixes #N, Resolves #N, #N solto). */
function extractIssueNumbers(text = '') {
  const linked = new Set();

  // Palavras-chave de fechamento (GitHub reconhece em inglês/pt)
  for (const m of text.matchAll(
    /(?:closes?|fixes?|resolves?|fecha|encerra)\s+#(\d+)/gi,
  )) {
    linked.add(parseInt(m[1], 10));
  }

  // Referências genéricas (#N que não são PR) — captura mas marca separado
  const generic = new Set();
  for (const m of text.matchAll(/#(\d+)/g)) {
    const n = parseInt(m[1], 10);
    if (!linked.has(n)) generic.add(n);
  }

  return { linked: [...linked], generic: [...generic] };
}

const STATE_LABEL = {
  OPEN: 'aberta',
  CLOSED: 'fechada',
};

export default {
  name: 'github-check-pr-issues',
  description: 'Lista issues vinculadas/fechadas pelo PR atual (ou --pr=N)',
  severity: 'warn',
  when: ['manual'],

  async run(ctx) {
    const { log, paths, args } = ctx;
    const flags = args.flags ?? {};

    try { requireToken(); } catch (err) {
      return { ok: false, message: err.message, fix_hint: 'Execute: gh auth login' };
    }

    // ─── Descobrir PR ──────────────────────────────────────────────────────────
    let prNumber = flags.pr ? parseInt(String(flags.pr), 10) : null;
    let prTitle = '';
    let prBody = '';

    if (!prNumber) {
      const branch = getCurrentBranch(paths.root);
      log.info(`Buscando PR para branch "${branch}"...`);
      try {
        const prs = JSON.parse(
          gh(`pr list --head "${branch}" --state open --json number,title,body`),
        );
        if (!prs.length) {
          return {
            ok: false,
            message: 'Nenhum PR aberto na branch atual.',
            fix_hint: 'Crie um PR com: prismanage github sync pr <título>',
          };
        }
        prNumber = prs[0].number;
        prTitle = prs[0].title;
        prBody = prs[0].body ?? '';
      } catch (err) {
        return {
          ok: false,
          message: `Erro ao buscar PR: ${err.message}`,
          fix_hint: 'Verifique auth: gh auth status',
        };
      }
    } else {
      log.info(`Buscando PR #${prNumber}...`);
      try {
        const data = JSON.parse(gh(`pr view ${prNumber} --json number,title,body`));
        prTitle = data.title;
        prBody = data.body ?? '';
      } catch (err) {
        return {
          ok: false,
          message: `PR #${prNumber} não encontrado: ${err.message}`,
          fix_hint: `Verifique se o PR existe: gh pr view ${prNumber}`,
        };
      }
    }

    // ─── Extrair refs do corpo ─────────────────────────────────────────────────
    log.info(`Analisando PR #${prNumber}: ${prTitle}`);
    const { linked, generic } = extractIssueNumbers(prBody);

    // ─── Buscar commits do PR para mais refs ───────────────────────────────────
    let commitMessages = '';
    try {
      commitMessages = gh(`pr view ${prNumber} --json commits --jq "[.commits[].messageHeadline] | join(\\"\\\\n\\")"`)
    } catch { /* best-effort */ }
    const fromCommits = extractIssueNumbers(commitMessages);
    for (const n of fromCommits.linked) {
      if (!linked.includes(n)) linked.push(n);
    }

    // ─── Sem nenhuma referência ────────────────────────────────────────────────
    if (!linked.length && !generic.length) {
      return {
        ok: false,
        severity: 'warn',
        message: `PR #${prNumber} não referencia nenhuma issue.`,
        fix_hint:
          'Crie uma issue e vincule: prismanage github make issue --title "..." ' +
          'e adicione "Closes #N" no corpo do PR.',
        details: [`PR: #${prNumber} — ${prTitle}`],
      };
    }

    // ─── Buscar estado das issues ──────────────────────────────────────────────
    const allRefs = [...new Set([...linked, ...generic])];
    const results = [];

    for (const n of allRefs) {
      try {
        const data = JSON.parse(gh(`issue view ${n} --json number,title,state,url`));
        results.push({
          number: data.number,
          title: data.title,
          state: data.state,
          url: data.url,
          closes: linked.includes(n),
        });
      } catch {
        results.push({ number: n, title: '(não encontrada)', state: 'UNKNOWN', url: null, closes: linked.includes(n) });
      }
    }

    // ─── Montar output ─────────────────────────────────────────────────────────
    const details = [`PR: #${prNumber} — ${prTitle}`, ''];

    const closes = results.filter((r) => r.closes);
    const refs = results.filter((r) => !r.closes);

    if (closes.length) {
      details.push('Fecha:');
      for (const r of closes) {
        const state = STATE_LABEL[r.state] ?? r.state;
        details.push(`  #${r.number} [${state}] ${r.title}`);
      }
    }
    if (refs.length) {
      details.push('');
      details.push('Referencia (sem fechar):');
      for (const r of refs) {
        const state = STATE_LABEL[r.state] ?? r.state;
        details.push(`  #${r.number} [${state}] ${r.title}`);
      }
    }

    const openLinked = closes.filter((r) => r.state === 'OPEN').length;
    const ok = closes.length > 0;

    return {
      ok,
      severity: 'warn',
      message: ok
        ? `PR #${prNumber} fecha ${closes.length} issue(s)${openLinked ? ` (${openLinked} ainda aberta(s))` : ''}.`
        : `PR #${prNumber} referencia issues mas nenhuma com "Closes/Fixes/Resolves".`,
      fix_hint: ok
        ? null
        : 'Adicione "Closes #N" no corpo do PR para vincular o fechamento.',
      details,
    };
  },
};
