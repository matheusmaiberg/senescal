/**
 * docs/check/prds — Painel/auditoria dos PRDs em docs/especificacoes/<feature>/.
 *
 * Convenção adotada: cada feature é uma pasta com prd.md (âncora) + ears/tasks/
 * status/decisions/context (runbook opcional). Os metadados vivem no frontmatter
 * YAML do status.md (status, owner, branch, updated, depends_on, required_by).
 * O vault é Obsidian: depends_on/required_by são wikilinks [[feature]] que
 * alimentam o graph — por isso validamos que resolvem.
 *
 * Convenção (root, âncora, núcleo, enum de status, staleness) vem do bloco `specs`
 * do manage.config.json — FONTE ÚNICA, compartilhada com docs check conventions.
 *
 * Audita (informativo, severity 'warn' — nunca bloqueia):
 *   - núcleo presente (required_files do bloco specs)
 *   - status válido (status_enum do bloco specs)
 *   - progresso de tasks (checkboxes)
 *   - branch declarada existe? PR aberto?
 *   - wikilinks depends_on/required_by resolvem (Obsidian-aware)
 *   - staleness (updated há > 60 dias)
 *
 * Comando: prismanage docs check prds [--verbose]
 * (A validação de "arquivos obrigatórios" canônica é o docs check conventions.)
 *
 * severity: 'warn'
 * when: ['manual', 'pre-push']
 */

import fsSync from 'node:fs';
import nodePath from 'node:path';
import { specsConfig, findFeatureDirs } from '#lib/specs';
import { git } from '../../lib/git.mjs';
import { ghCli } from '../../github/lib/sh.mjs';

// Convenção (root, âncora, núcleo, enum de status, staleness) vem do bloco `specs`
// do manage.config.json — FONTE ÚNICA, compartilhada com docs check conventions.

// ─── parsers ──────────────────────────────────────────────────────────────────

function parseFrontmatter(text) {
  const m = text.match(/^---\r?\n([\s\S]*?)\r?\n---/);
  if (!m) return {};
  const fm = {};
  for (const line of m[1].split(/\r?\n/)) {
    const mm = line.match(/^([A-Za-z_][\w-]*):\s*(.*)$/);
    if (!mm) continue;
    let v = mm[2].trim().replace(/\s+#.*$/, '').trim(); // tira comentário inline
    v = v.replace(/^["']|["']$/g, ''); // tira aspas externas
    fm[mm[1]] = v;
  }
  return fm;
}

/** Extrai alvos de wikilinks [[alvo]] / [[alvo|alias]] / [[alvo#heading]] (só o basename). */
function extractWikilinks(raw) {
  return [...String(raw).matchAll(/\[\[([^\]]+)\]\]/g)].map((m) => {
    const target = m[1].split('|')[0].split('#')[0].trim();
    return target.split('/').pop();
  });
}

function parseTasks(text) {
  return [...text.matchAll(/^\s*[-*]\s+\[([ xX])\]/gm)].map((m) => m[1].toLowerCase() === 'x');
}

function daysSince(dateStr) {
  const t = Date.parse(dateStr);
  if (Number.isNaN(t)) return null;
  return Math.floor((Date.now() - t) / 86400000);
}

// ─── fs / git / gh helpers ──────────────────────────────────────────────────────

function gitSafe(args, cwd) {
  const res = git(args, { cwd, allowFail: true, timeout: 5000 });
  return res.ok ? res.stdout : '';
}

function branchExists(branch, root, allBranches) {
  if (!branch) return false;
  return allBranches.some((l) =>
    l.replace(/^\*?\s+/, '').replace('remotes/origin/', '').trim() === branch);
}

function getOpenPR(branch) {
  if (!branch) return null;
  try {
    const out = ghCli(['pr', 'list', '--head', branch, '--state', 'open', '--json', 'number'], { timeout: 8000 });
    const prs = JSON.parse(out || '[]');
    return prs[0] ?? null;
  } catch { return null; }
}

// ─── plugin ───────────────────────────────────────────────────────────────────

export default {
  name: 'docs-check-prds',
  description: 'Painel dos PRDs em docs/especificacoes/ (status, tasks, branch/PR, wikilinks Obsidian)',
  severity: 'warn',
  when: ['manual', 'pre-push'],

  async run(ctx) {
    const { log, paths, args } = ctx;
    const verbose = !!(args.flags.verbose ?? args.flags.v);
    const cfg = specsConfig(ctx);
    const specsRel = cfg.root;
    const CORE = cfg.required_files;
    const VALID_STATUS = new Set(cfg.status_enum);
    const STALE_DAYS = cfg.stale_days;
    const specsRoot = nodePath.join(paths.root, cfg.root);

    if (!fsSync.existsSync(specsRoot)) {
      return { ok: true, message: `${specsRel} não existe — nada a validar` };
    }

    const dirs = findFeatureDirs(specsRoot, cfg.anchor, cfg.skip_dirs);
    if (dirs.length === 0) {
      return { ok: true, message: `Nenhum PRD (prd.md) em ${specsRel}` };
    }

    const featureNames = new Set(dirs.map((d) => nodePath.basename(d)));
    const allBranches = gitSafe(['branch', '-a'], paths.root).split('\n');

    log.info(`Auditando ${dirs.length} PRD(s) em ${specsRel}...`);

    const rows = [];
    const brokenLinks = [];
    const invalidStatus = [];

    for (const dir of dirs) {
      const rel = nodePath.relative(specsRoot, dir).replace(/\\/g, '/');
      const has = (f) => fsSync.existsSync(nodePath.join(dir, f));
      const read = (f) => { try { return fsSync.readFileSync(nodePath.join(dir, f), 'utf8'); } catch { return ''; } };

      const prdFm = parseFrontmatter(read('prd.md'));
      const stFm = has('status.md') ? parseFrontmatter(read('status.md')) : {};

      const status = (stFm.status || '').trim();
      const branch = (stFm.branch || '').trim();
      const updated = (stFm.updated || '').trim();
      const missingCore = CORE.filter((f) => !has(f));

      // tasks
      const tasks = has('tasks.md') ? parseTasks(read('tasks.md')) : [];
      const done = tasks.filter(Boolean).length;

      // status válido?
      if (status && !VALID_STATUS.has(status)) invalidStatus.push(`${rel}: status "${status}"`);

      // wikilinks (depends_on / required_by) resolvem?
      const links = [...extractWikilinks(stFm.depends_on || ''), ...extractWikilinks(stFm.required_by || '')];
      for (const tgt of links) {
        if (!featureNames.has(tgt)) brokenLinks.push(`${rel}: [[${tgt}]] não resolve`);
      }

      // branch / PR (só se declarada)
      const gitExists = branch ? branchExists(branch, paths.root, allBranches) : null;
      const pr = gitExists ? getOpenPR(branch) : null;

      // staleness
      const age = updated ? daysSince(updated) : null;

      rows.push({
        rel, title: prdFm.title || rel, status, branch, updated, age,
        missingCore, done, total: tasks.length, gitExists, pr,
      });
    }

    // ── painel ────────────────────────────────────────────────────────────────
    rows.sort((a, b) => a.rel.localeCompare(b.rel));
    const lines = rows.map((r) => {
      const st = (r.status || '?').padEnd(12);
      const name = r.rel.padEnd(28);
      const core = r.missingCore.length ? `✗núcleo(-${r.missingCore.length})` : '✓núcleo  ';
      const tk = r.total ? `${r.done}/${r.total} tasks`.padEnd(11) : '─ tasks   ';
      const br = r.branch
        ? (r.gitExists ? (r.pr ? `✓PR#${r.pr.number}` : '○PR') : '○branch')
        : '';
      const stale = r.age != null && r.age > STALE_DAYS ? `⏳${r.age}d` : '';
      return `${st} ${name} ${core}  ${tk}  ${br} ${stale}`.trimEnd();
    });

    const verboseLines = [];
    if (verbose) {
      for (const r of rows) {
        if (!r.missingCore.length) continue;
        verboseLines.push(`  ${r.rel}: falta ${r.missingCore.join(', ')}`);
      }
    }

    // ── saúde ───────────────────────────────────────────────────────────────────
    const issues = [];
    if (brokenLinks.length) issues.push(`${brokenLinks.length} wikilink(s) quebrado(s)`);
    if (invalidStatus.length) issues.push(`${invalidStatus.length} status inválido(s)`);
    const semNucleo = rows.filter((r) => r.missingCore.length).length;
    if (semNucleo) issues.push(`${semNucleo} sem núcleo completo`);

    const stale = rows.filter((r) => r.age != null && r.age > STALE_DAYS).length;
    let loose = 0;
    try { loose = fsSync.readdirSync(specsRoot).filter((f) => /^PRD-.*\.md$/i.test(f)).length; } catch { /* ignora */ }
    const notes = [
      loose ? `${loose} PRD-*.md solto(s) na raiz — migrar p/ pasta-feature (prd.md)` : null,
      stale ? `${stale} PRD(s) sem atualizar há > ${STALE_DAYS}d` : null,
      `${rows.filter((r) => r.status === 'shipped' || r.status === 'done').length} shipped · ${rows.filter((r) => r.status === 'in-progress').length} in-progress · ${rows.filter((r) => r.status === 'blocked').length} blocked`,
    ].filter(Boolean);

    const ok = issues.length === 0;

    const audit = {
      stale: rows
        .filter((r) => r.age != null && r.age > STALE_DAYS)
        .map((r) => ({ feature: r.rel, days: r.age })),
      brokenLinks: brokenLinks.slice(),
      invalidStatus: invalidStatus.slice(),
      incompleteCore: rows
        .filter((r) => r.missingCore.length)
        .map((r) => ({ feature: r.rel, missing: r.missingCore.slice() })),
      loosePrds: loose,
      summary: {
        total: rows.length,
        shipped: rows.filter((r) => r.status === 'shipped' || r.status === 'done').length,
        inProgress: rows.filter((r) => r.status === 'in-progress').length,
        blocked: rows.filter((r) => r.status === 'blocked').length,
      },
    };

    return {
      ok,
      message: ok
        ? `${rows.length} PRD(s) em ${specsRel} — sem problemas`
        : `${rows.length} PRD(s) — ${issues.join(', ')}`,
      fix_hint: ok ? null
        : [brokenLinks.length && 'Conserte os wikilinks (Obsidian graph)',
           invalidStatus.length && `status válido: ${[...VALID_STATUS].join(' | ')}`,
           semNucleo && 'complete o núcleo (prismanage docs check conventions detalha)'].filter(Boolean).join(' | '),
      details: [
        ...lines,
        ...(brokenLinks.length ? ['', '✗ wikilinks quebrados:', ...brokenLinks.map((b) => `  ${b}`)] : []),
        ...(invalidStatus.length ? ['', '✗ status inválido:', ...invalidStatus.map((s) => `  ${s}`)] : []),
        ...verboseLines,
        '', ...notes,
      ],
      audit,
      open_questions: [],
    };
  },
};
