/**
 * github/check/plan.mjs — Dashboard de plano do milestone ativo
 *
 * Comando: prismanage github check plan
 *
 * Mostra em uma tela:
 *   - milestone ativo e progresso
 *   - issues abertas vinculadas ao milestone
 *   - PRs abertos vinculados ao milestone
 *   - specs bloqueadas (status === 'blocked')
 *   - dependências entre specs (depends_on / required_by via wikilinks)
 *
 * Read-only — não modifica nada.
 */

import fsSync from 'node:fs';
import nodePath from 'node:path';

import { requireToken } from '../lib/github.mjs';
import { REPO_OWNER, REPO_NAME } from '../lib/config.mjs';
import { ghCli } from '../lib/sh.mjs';
import { getActiveMilestone, listMilestones } from '../lib/milestones.mjs';
import { specsConfig, findFeatureDirs } from '#lib/specs';

// ─── helpers ──────────────────────────────────────────────────────────────────

function parseFrontmatter(text) {
  const m = text.match(/^---\r?\n([\s\S]*?)\r?\n---/);
  if (!m) return {};
  const fm = {};
  for (const line of m[1].split(/\r?\n/)) {
    const mm = line.match(/^([A-Za-z_][\w-]*):\s*(.*)$/);
    if (!mm) continue;
    let v = mm[2].trim().replace(/\s+#.*$/, '').trim();
    v = v.replace(/^["']|["']$/g, '');
    fm[mm[1]] = v;
  }
  return fm;
}

function extractWikilinks(raw) {
  return [...String(raw).matchAll(/\[\[([^\]]+)\]\]/g)].map((m) => {
    const target = m[1].split('|')[0].split('#')[0].trim();
    return target.split('/').pop();
  });
}

function getMilestoneIssues(number, state) {
  const raw = ghCli([
    'api',
    `repos/${REPO_OWNER}/${REPO_NAME}/issues`,
    '-X', 'GET',
    '-f', `milestone=${number}`,
    '-f', `state=${state}`,
    '-f', 'per_page=100',
  ]);
  return JSON.parse(raw).filter(i => !i.pull_request);
}

function getMilestonePRs(number) {
  const raw = ghCli([
    'api',
    `repos/${REPO_OWNER}/${REPO_NAME}/issues`,
    '-X', 'GET',
    '-f', `milestone=${number}`,
    '-f', 'state=open',
    '-f', 'per_page=100',
  ]);
  return JSON.parse(raw).filter(i => i.pull_request);
}

// ─── plugin ───────────────────────────────────────────────────────────────────

export default {
  name: 'github-check-plan',
  description: 'Dashboard do milestone ativo: issues, PRs, specs bloqueadas e dependências',
  severity: 'warn',
  when: ['manual'],
  supports_dry_run: false,

  async run(ctx) {
    const { log, paths, args } = ctx;
    const verbose = !!(args.flags.verbose ?? args.flags.v);

    const auth = requireToken();
    if (!auth.ok) {
      return { ok: false, message: auth.error, fix_hint: 'Execute: gh auth login' };
    }

    // ── 1. Milestone ativo ─────────────────────────────────────────────────────
    const active = getActiveMilestone();
    if (!active) {
      return {
        ok: false,
        message: 'Nenhum milestone ativo',
        fix_hint: 'Ative um milestone: prismanage github sync milestone-activate [query]',
      };
    }

    log.info(`Carregando plano do milestone #${active.number}...`);

    let milestone = null;
    try {
      milestone = listMilestones({ state: 'open' }).find(m => m.number === active.number) ?? null;
    } catch { /* best-effort */ }

    const openIssues = milestone ? (milestone.open_issues ?? 0) : 0;
    const closedIssues = milestone ? (milestone.closed_issues ?? 0) : 0;
    const totalIssues = openIssues + closedIssues;
    const pct = totalIssues > 0 ? Math.round((closedIssues / totalIssues) * 100) : 0;

    // ── 2. Issues e PRs do milestone ───────────────────────────────────────────
    let issues = [];
    let prs = [];
    try {
      issues = getMilestoneIssues(active.number, 'open');
    } catch (err) {
      log.warn(`Não foi possível buscar issues: ${err.message}`);
    }
    try {
      prs = getMilestonePRs(active.number);
    } catch (err) {
      log.warn(`Não foi possível buscar PRs: ${err.message}`);
    }

    // ── 3. Specs e dependências ────────────────────────────────────────────────
    const cfg = specsConfig(ctx);
    const specsRoot = nodePath.join(paths.root, cfg.root);
    const dirs = fsSync.existsSync(specsRoot)
      ? findFeatureDirs(specsRoot, cfg.anchor, cfg.skip_dirs)
      : [];

    const featureNames = new Set(dirs.map(d => nodePath.basename(d)));

    const blocked = [];
    const dependencies = [];

    for (const dir of dirs) {
      const rel = nodePath.relative(specsRoot, dir).replace(/\\/g, '/');
      const statusPath = nodePath.join(dir, cfg.frontmatter_file);
      if (!fsSync.existsSync(statusPath)) continue;

      const fm = parseFrontmatter(fsSync.readFileSync(statusPath, 'utf8'));
      if (fm.status === 'blocked') {
        blocked.push({ rel, feature: fm.feature || rel });
      }

      const deps = extractWikilinks(fm.depends_on || '');
      const required = extractWikilinks(fm.required_by || '');

      for (const target of deps) {
        if (!featureNames.has(target)) {
          dependencies.push(`${rel} → [[${target}]] (não encontrado)`);
        } else if (verbose) {
          dependencies.push(`${rel} → [[${target}]]`);
        }
      }

      for (const source of required) {
        if (!featureNames.has(source)) {
          dependencies.push(`[[${source}]] → ${rel} (não encontrado)`);
        } else if (verbose) {
          dependencies.push(`[[${source}]] → ${rel}`);
        }
      }
    }

    // ── 4. Montar saída ────────────────────────────────────────────────────────
    const details = [];

    details.push(`Milestone: #${active.number} "${active.title}"`);
    details.push(`Progresso: ${closedIssues}/${totalIssues} (${pct}%) — ${openIssues} aberta(s)`);
    details.push('');

    if (issues.length) {
      details.push(`Issues abertas (${issues.length}):`);
      for (const i of issues.slice(0, 20)) {
        details.push(`  #${i.number} ${i.title}`);
      }
      if (issues.length > 20) details.push(`  ... e mais ${issues.length - 20}`);
    } else {
      details.push('Issues abertas: nenhuma');
    }
    details.push('');

    if (prs.length) {
      details.push(`PRs abertos (${prs.length}):`);
      for (const p of prs) {
        details.push(`  #${p.number} ${p.title}`);
      }
    } else {
      details.push('PRs abertos: nenhum');
    }
    details.push('');

    if (blocked.length) {
      details.push(`Specs bloqueadas (${blocked.length}):`);
      for (const b of blocked) {
        details.push(`  ${b.rel} (${b.feature})`);
      }
    } else {
      details.push('Specs bloqueadas: nenhuma');
    }
    details.push('');

    if (dependencies.length) {
      details.push(`Dependências (${dependencies.length}):`);
      for (const d of dependencies) {
        details.push(`  ${d}`);
      }
    } else {
      details.push('Dependências: nenhuma');
    }

    const ok = blocked.length === 0 && dependencies.filter(d => d.includes('não encontrado')).length === 0;

    return {
      ok,
      message: `Plano #${active.number}: ${closedIssues}/${totalIssues} (${pct}%) · ${issues.length} issue(s) · ${prs.length} PR(s) · ${blocked.length} blocked`,
      details,
      open_questions: [],
    };
  },
};
