/**
 * github/sync/deps.mjs — Sincroniza "Depende de: #N" (texto) → dependências NATIVAS do GitHub
 *
 * Torna a dependência um objeto do GitHub (blocked_by) em vez de convenção
 * textual: o board mostra o bloqueio, e `check queue` passa a ler da API.
 * Idempotente: só adiciona o que falta.
 *
 * Comando: prismanage github sync deps --milestone <n>
 *          prismanage github sync deps <#issue>
 */

import nodePath from 'node:path';
import { readFileSync, readdirSync, statSync } from 'node:fs';

import {
  listMilestoneIssues,
  getIssueState,
  getNativeBlockedBy,
  addNativeBlockedBy,
  parseDependsOn,
} from '../lib/github.mjs';
import { requireAuth, requireIssueArg, resolveMilestoneArg } from '../lib/plugin-kit.mjs';
import { specsConfig } from '#lib/specs';

// ─── helpers para --from-specs ────────────────────────────────────────────────

function parseFrontmatter(text) {
  const m = text.match(/^---\r?\n([\s\S]*?)\r?\n---/);
  if (!m) return {};
  const fm = {};
  for (const line of m[1].split(/\r?\n/)) {
    const kv = line.match(/^(\S[^:]*?)\s*:\s*(.*)$/);
    if (!kv) continue;
    let v = kv[2].trim().replace(/\s+#.*$/, '').trim();
    v = v.replace(/^["']|["']$/g, '');
    fm[kv[1].trim()] = v;
  }
  return fm;
}

function parseFeatureList(raw) {
  if (!raw) return [];
  const s = String(raw).trim();
  if (s.startsWith('[')) {
    // YAML/JSON list: ["a", "b", "c"] ou [a, b, c]
    try {
      const parsed = JSON.parse(s.replace(/'/g, '"'));
      if (Array.isArray(parsed)) return parsed.map((x) => String(x).trim()).filter(Boolean);
    } catch {
      // fallback para regex
      return [...s.matchAll(/["']([^"']+)["']/g)].map((m) => m[1].trim()).filter(Boolean);
    }
  }
  // Wikilinks: [[feature]] ou [[feature|alias]]
  return [...s.matchAll(/\[\[([^\]|]+)/g)].map((m) => m[1].trim()).filter(Boolean);
}

function loadSpecIndex(ctx) {
  const cfg = specsConfig(ctx);
  const root = nodePath.join(ctx.paths.root, cfg.root);
  const index = new Map();
  if (!statSync(root, { throwIfNoEntry: false })?.isDirectory()) return index;

  for (const entry of readdirSync(root, { withFileTypes: true })) {
    if (!entry.isDirectory() || entry.name.startsWith('.') || cfg.skip_dirs?.includes(entry.name)) continue;
    const statusPath = nodePath.join(root, entry.name, cfg.frontmatter_file);
    if (!statSync(statusPath, { throwIfNoEntry: false })?.isFile()) continue;

    let fm;
    try { fm = parseFrontmatter(readFileSync(statusPath, 'utf8')); } catch { continue; }
    const issue = Number(fm.issue);
    if (!issue || Number.isNaN(issue)) continue;

    index.set(entry.name, {
      issue,
      depends_on: parseFeatureList(fm.depends_on),
      required_by: parseFeatureList(fm.required_by),
    });
  }
  return index;
}

function planDepsFromSpecs(ctx, { milestoneNumber, dryRun: _dryRun, log: _log }) {
  const index = loadSpecIndex(ctx);
  if (index.size === 0) return { planned: [], details: ['Nenhuma spec com campo issue encontrada'] };

  // Se milestone foi passado, filtra só as issues do milestone
  let allowedIssues = null;
  if (milestoneNumber) {
    const msIssues = listMilestoneIssues(milestoneNumber, { state: 'all' });
    allowedIssues = new Set(msIssues.map((i) => i.number));
  }

  const planned = [];
  const details = [];

  for (const [, data] of index) {
    if (!data.depends_on.length) continue;
    if (allowedIssues && !allowedIssues.has(data.issue)) continue;

    const existing = new Set(getNativeBlockedBy(data.issue).map((d) => d.number));
    const missing = [];

    for (const depFeature of data.depends_on) {
      const dep = index.get(depFeature);
      if (!dep) {
        details.push(`#${data.issue}: dependência "${depFeature}" não resolve para issue`);
        continue;
      }
      if (!existing.has(dep.issue)) {
        missing.push(dep.issue);
      }
    }

    if (missing.length === 0) {
      details.push(`#${data.issue}: deps nativas já em dia (${data.depends_on.map((f) => f).join(', ')})`);
      continue;
    }
    planned.push({ issue: data.issue, add: missing });
    details.push(`#${data.issue}: adicionar blocked_by → ${missing.map((n) => `#${n}`).join(', ')}`);
  }

  return { planned, details };
}

export default {
  name: 'github-sync-deps',
  description: 'Cria dependências nativas do GitHub (blocked_by) a partir das linhas "Depende de: #N" das issues ou dos depends_on das specs (--from-specs)',
  when: ['manual'],
  supports_dry_run: true,
  usage: [
    'prismanage github sync deps --milestone 2      # todas as issues do milestone',
    'prismanage github sync deps 16                 # uma issue',
    'prismanage github sync deps --milestone 2 --from-specs  # usa depends_on das specs',
    'prismanage github sync deps --milestone 2 --dry-run',
  ],

  async run(ctx) {
    const { log, args } = ctx;
    const { dryRun } = args;
    const fromSpecs = args.flags['from-specs'] === true;

    const auth = requireAuth();
    if (auth.fail) return auth.fail;

    let planned = [];
    let details = [];
    let milestoneNumber = null;

    if (fromSpecs) {
      const ms = resolveMilestoneArg(args, { usageHint: 'prismanage github sync deps --milestone <n> --from-specs' });
      if (ms.fail) return ms.fail;
      milestoneNumber = ms.number;
      log.info(`Sincronizando dependências a partir das specs do milestone #${milestoneNumber}…`);
      ({ planned, details } = planDepsFromSpecs(ctx, { milestoneNumber, dryRun, log }));
    } else {
      // Alvos: issue única (positional) ou milestone inteiro
      let targets = [];
      if (args.positional[0]) {
        const res = requireIssueArg(args, 'sync deps', { withBody: true });
        if (res.fail) return res.fail;
        targets = [{ number: res.issue.number, title: res.issue.title, body: res.meta.body ?? '' }];
      } else {
        const ms = resolveMilestoneArg(args, { usageHint: 'prismanage github sync deps --milestone <n>' });
        if (ms.fail) return ms.fail;
        milestoneNumber = ms.number;
        log.info(`Lendo issues do milestone #${milestoneNumber}…`);
        targets = listMilestoneIssues(milestoneNumber, { state: 'all' });
      }

      for (const t of targets) {
        const textDeps = parseDependsOn(t.body);
        if (textDeps.length === 0) continue;

        const existing = new Set(getNativeBlockedBy(t.number).map((d) => d.number));
        const missing = textDeps.filter((d) => !existing.has(d));

        if (missing.length === 0) {
          details.push(`#${t.number}: deps nativas já em dia (${textDeps.map((d) => `#${d}`).join(', ')})`);
          continue;
        }
        planned.push({ issue: t.number, add: missing });
        details.push(`#${t.number}: adicionar blocked_by → ${missing.map((d) => `#${d}`).join(', ')}`);
      }
    }

    if (planned.length === 0) {
      return {
        ok: true,
        message: 'Nada a sincronizar — dependências nativas já refletem o texto',
        details,
        next_command: milestoneNumber != null ? `prismanage github check queue --milestone ${milestoneNumber}` : null,
      };
    }

    if (dryRun) {
      return {
        ok: true,
        result: 'dry-run',
        message: `dry-run: ${planned.length} issue(s) receberiam dependências nativas`,
        details,
      };
    }

    let added = 0;
    for (const p of planned) {
      for (const dep of p.add) {
        const blocking = getIssueState(dep); // precisa do id de banco
        log.info(`#${p.issue} blocked_by #${dep}…`);
        try {
          addNativeBlockedBy(p.issue, blocking.id);
          added++;
        } catch (err) {
          details.push(`FALHA #${p.issue} ← #${dep}: ${err.message.split('\n')[0]}`);
        }
      }
    }

    return {
      ok: true,
      message: `${added} dependência(s) nativa(s) criadas em ${planned.length} issue(s)`,
      details,
      next_command: milestoneNumber != null ? `prismanage github check queue --milestone ${milestoneNumber}` : null,
    };
  },
};
