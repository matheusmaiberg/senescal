/**
 * docs/check/prds.mjs
 *
 * Audita PRDs na nova estrutura docs/projeto/prds/:
 *   - Branch git existe?
 *   - PR aberto para a branch?
 *   - Triplete completo? (prd + tasks + revisions)
 *   - Tasks: quantas concluidas?
 *   - Status e Prioridade declarados?
 *
 * Comando: prismanage docs check prds
 *          prismanage docs check prds --verbose   (lista tasks de cada PRD)
 *
 * severity: 'warn' — informativo, nunca bloqueia
 * when: ['manual']
 */

import fsSync from 'node:fs';
import nodePath from 'node:path';
import { execSync, spawnSync } from 'node:child_process';

const PRDS_DIR = nodePath.join('docs', 'projeto', 'prds');
const SKIP_DIRS = new Set(['_convention']);
const FOLDER_RE = /^\((\d+)\) (.+)$/;
const FILE_RE   = /^([a-z]+)\.(prd|tasks|revisions)\.([a-z0-9-]+)\.md$/;

// ─── parsers ──────────────────────────────────────────────────────────────────

function parseMeta(text) {
  const meta = {};
  // Blockquote: > **Chave:** Valor
  for (const line of text.split('\n')) {
    const m = line.match(/^>\s*\*\*([^*:]+):\*\*\s*(.+)/);
    if (m) {
      const key = m[1].trim().toLowerCase().replace(/\s+/g, '_');
      meta[key] = m[2].trim();
    }
  }
  return meta;
}

function parseTasks(text) {
  return [...text.matchAll(/^[-*]\s+\[([ xX])\]\s+(.+)/gm)]
    .map(m => ({ done: m[1].toLowerCase() === 'x', text: m[2].trim() }));
}

// ─── git helpers ──────────────────────────────────────────────────────────────

function gitSafe(cmd, cwd) {
  try {
    return execSync(cmd, { cwd, encoding: 'utf-8', timeout: 5000, stdio: ['pipe', 'pipe', 'pipe'] }).trim();
  } catch { return ''; }
}

function branchExists(branch, root) {
  if (!branch) return false;
  const all = gitSafe('git branch -a', root);
  return all.split('\n').some(l =>
    l.replace(/^\*?\s+/, '').replace('remotes/origin/', '').trim() === branch
  );
}

// ─── gh helper (best-effort, nao bloqueia) ────────────────────────────────────

function getOpenPR(branch) {
  if (!branch) return null;
  const res = spawnSync(
    'gh', ['pr', 'list', '--head', branch, '--state', 'open', '--json', 'number,url,title'],
    { encoding: 'utf-8', timeout: 8000 }
  );
  if (res.status !== 0 || !res.stdout.trim()) return null;
  try {
    const prs = JSON.parse(res.stdout.trim());
    return prs.length > 0 ? prs[0] : null;
  } catch { return null; }
}

// ─── plugin ───────────────────────────────────────────────────────────────────

export default {
  name: 'docs-check-prds',
  description: 'Audita PRDs em docs/projeto/prds/: branch, PR, triplete e tasks',
  severity: 'warn',
  when: ['manual'],

  async run({ log, paths, args }) {
    const verbose = !!(args.flags.verbose ?? args.flags.v);
    const prdsDir = nodePath.join(paths.root, PRDS_DIR);

    if (!fsSync.existsSync(prdsDir)) {
      return {
        ok: false,
        message: `Pasta nao encontrada: ${PRDS_DIR}`,
        fix_hint: 'Crie docs/projeto/prds/ ou execute prismanage docs make prd <tipo> <func> <branch>',
      };
    }

    // ── scan de pastas ────────────────────────────────────────────────────────

    let rootEntries;
    try { rootEntries = fsSync.readdirSync(prdsDir, { withFileTypes: true }); }
    catch { return { ok: false, message: `Erro ao ler ${PRDS_DIR}` }; }

    const folders = rootEntries.filter(e => {
      return e.isDirectory() && !SKIP_DIRS.has(e.name) && FOLDER_RE.test(e.name);
    });

    if (folders.length === 0) {
      return { ok: true, message: `Nenhum PRD encontrado em ${PRDS_DIR}` };
    }

    log.info(`Auditando ${folders.length} pasta(s)...`);

    // ── processar cada pasta ──────────────────────────────────────────────────

    const rows = [];

    for (const folder of folders) {
      const [, nn, branchSlug] = FOLDER_RE.exec(folder.name);
      const folderPath = nodePath.join(prdsDir, folder.name);

      let files;
      try { files = fsSync.readdirSync(folderPath, { withFileTypes: true }); }
      catch { continue; }

      // Agrupar por funcionalidade
      // funcs[funcionalidade] = { prd: filename, tasks: filename, revisions: filename }
      const funcs = {};
      for (const f of files) {
        if (!f.isFile()) continue;
        const m = FILE_RE.exec(f.name);
        if (!m) continue;
        const [, tipo, artifact, funcionalidade] = m;
        if (!funcs[funcionalidade]) funcs[funcionalidade] = { tipo, prd: null, tasks: null, revisions: null };
        funcs[funcionalidade][artifact] = f.name;
      }

      for (const [func, triplet] of Object.entries(funcs)) {
        const { tipo, prd: prdFile, tasks: tasksFile } = triplet;

        // Ler metadados do .prd.
        let meta = {};
        if (prdFile) {
          const content = fsSync.readFileSync(nodePath.join(folderPath, prdFile), 'utf8');
          meta = parseMeta(content);
        }

        const branch = meta.branch ?? branchSlug;
        const status    = meta.status    ?? '?';
        const prioridade = meta.prioridade ?? '?';

        // Ler tasks
        let tasksDone = 0, tasksTotal = 0, taskLines = [];
        if (tasksFile) {
          const content = fsSync.readFileSync(nodePath.join(folderPath, tasksFile), 'utf8');
          const parsed = parseTasks(content);
          tasksDone  = parsed.filter(t => t.done).length;
          tasksTotal = parsed.length;
          taskLines  = parsed;
        }

        // Git: branch existe?
        const gitExists = branchExists(branch, paths.root);

        // PR aberto (best-effort)
        const pr = gitExists ? getOpenPR(branch) : null;

        // Triplete completo?
        const hasAll = !!(triplet.prd && triplet.tasks && triplet.revisions);

        rows.push({
          nn, folder: folder.name, func, tipo,
          branch, status, prioridade,
          gitExists, pr,
          hasAll, triplet,
          tasksDone, tasksTotal, taskLines,
        });
      }
    }

    // ── formatar output ───────────────────────────────────────────────────────

    const lines = rows.map(r => {
      const prio   = r.prioridade !== '?' ? `[${r.prioridade}]`.padEnd(5) : '[?]  ';
      const tipo   = r.tipo.padEnd(8);
      const func   = r.func.padEnd(24);
      const br     = (r.branch ?? '(sem branch)').padEnd(32);
      const git    = r.gitExists ? '✓branch' : '○branch';
      const prStr  = r.pr ? `✓PR#${r.pr.number}` : (r.gitExists ? '○PR    ' : '       ');
      const triple = r.hasAll ? '✓triplete' : `✗triplete`;
      const tasks  = r.tasksTotal > 0 ? `${r.tasksDone}/${r.tasksTotal} tasks` : '─ tasks ';
      return `${prio} ${tipo} ${func} ${br} ${git}  ${prStr}  ${triple}  ${tasks}`;
    });

    const verboseLines = [];
    if (verbose) {
      for (const r of rows) {
        if (r.taskLines.length === 0) continue;
        verboseLines.push('', `── ${r.func} (${r.tipo}, ${r.branch}) ──`);
        for (const t of r.taskLines) {
          verboseLines.push(`  ${t.done ? '[x]' : '[ ]'} ${t.text}`);
        }
      }
    }

    // ── calcular saude geral ──────────────────────────────────────────────────

    const semBranch    = rows.filter(r => !r.branch).length;
    const semTriplete  = rows.filter(r => !r.hasAll).length;
    const semPR        = rows.filter(r => r.gitExists && !r.pr).length;

    const issues = [];
    if (semTriplete > 0) issues.push(`${semTriplete} sem triplete completo`);
    if (semPR > 0)       issues.push(`${semPR} com branch sem PR`);
    if (semBranch > 0)   issues.push(`${semBranch} sem Branch declarado`);

    const ok = issues.length === 0;

    const hints = [
      semTriplete > 0 && `ℹ prismanage docs make prd <tipo> <func> <branch> — cria o triplete completo`,
      semPR > 0       && `ℹ prismanage github sync pr "<titulo>" — abre PR para a branch`,
      !verbose        && `ℹ prismanage docs check prds --verbose — lista tasks de cada PRD`,
    ].filter(Boolean);

    return {
      ok,
      message: ok
        ? `${rows.length} funcionalidade(s) em ${folders.length} pasta(s) — tudo ok`
        : `${rows.length} PRD(s) — ${issues.join(', ')}`,
      fix_hint: issues.length > 0 ? issues.join(' | ') : null,
      details: [
        ...lines,
        ...verboseLines,
        '',
        ...hints,
      ],
    };
  },
};
