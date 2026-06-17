/**
 * github/check/branches.mjs — Classifica branches remotos como stale ou ativos
 *
 * Comando: prismanage github check branches
 *
 * Classifica cada branch remoto em:
 *   - merged        : git confirma que está em origin/master
 *   - squash_merged : ahead=1 (fingerprint de squash merge do GitHub)
 *   - active        : ahead > 1 — trabalho real não mergeado
 *   - ambiguous     : ahead > 1 e padrão incomum — requer inspeção manual
 *
 * Read-only — só consulta, não modifica nada.
 */

import { git } from '../../lib/git.mjs';
import { requireToken } from '../lib/github.mjs';

const SKIP = new Set(['origin/master', 'origin/HEAD', 'origin/preview']);

export default {
  name: 'github-check-branches',
  description: 'Classifica branches remotos: merged, squash-merged (stale), ativos e ambíguos',
  severity: 'warn',
  when: ['manual'],
  supports_dry_run: false, // read-only — dry-run não se aplica

  async run(ctx) {
    const { log, paths } = ctx;
    const root = paths.root;

    const auth = requireToken();
    if (!auth.ok) {
      return { ok: false, message: auth.error, fix_hint: 'Execute: gh auth login' };
    }

    log.info('Atualizando refs remotos (fetch --prune)...');
    git(['fetch', '--prune', 'origin'], { cwd: root, allowFail: true });

    const refsRaw = git(
      ['for-each-ref', '--sort=committerdate',
       '--format=%(refname:short)|%(committerdate:relative)|%(committerdate:short)',
       'refs/remotes/origin/'],
      { cwd: root },
    ).stdout;

    const allRefs = refsRaw
      .split('\n')
      .filter(Boolean)
      .map(line => {
        const [ref, relative, date] = line.split('|');
        return { ref: ref.trim(), relative: relative?.trim(), date: date?.trim() };
      })
      .filter(r => !SKIP.has(r.ref));

    if (allRefs.length === 0) {
      return { ok: true, message: 'Nenhum branch remoto além de master/preview' };
    }

    const mergedRaw = git(
      ['branch', '-r', '--merged', 'origin/master'],
      { cwd: root },
    ).stdout;
    const mergedSet = new Set(
      mergedRaw.split('\n').map(s => s.trim()).filter(Boolean),
    );

    const merged = [];
    const squashMerged = [];
    const active = [];
    const ambiguous = [];

    for (const { ref, relative, date } of allRefs) {
      const branchName = ref.replace('origin/', '');

      if (mergedSet.has(ref)) {
        merged.push({ branchName, relative, date });
        continue;
      }

      const ahead = parseInt(
        git(['rev-list', '--count', `origin/master..${ref}`], { cwd: root, allowFail: true }).stdout,
        10,
      ) || 0;
      const behind = parseInt(
        git(['rev-list', '--count', `${ref}..origin/master`], { cwd: root, allowFail: true }).stdout,
        10,
      ) || 0;

      const entry = { branchName, relative, date, ahead, behind };

      if (ahead === 1 && behind > 10) {
        squashMerged.push(entry);
      } else if (ahead > 1) {
        active.push(entry);
      } else {
        ambiguous.push(entry);
      }
    }

    const details = [];
    const openQuestions = [];

    if (merged.length) {
      details.push(`── MERGED (git confirmado) ── ${merged.length}`);
      for (const b of merged) {
        details.push(`  ${b.branchName.padEnd(42)} ${b.date}  ${b.relative}`);
      }
    }

    if (squashMerged.length) {
      details.push(`── SQUASH-MERGED (stale, ahead=1) ── ${squashMerged.length}`);
      for (const b of squashMerged) {
        details.push(`  ${b.branchName.padEnd(42)} ${b.date}  +${b.ahead}/-${b.behind}`);
      }
    }

    if (active.length) {
      details.push(`── ATIVOS (trabalho não mergeado) ── ${active.length}`);
      for (const b of active) {
        details.push(`  ${b.branchName.padEnd(42)} ${b.date}  +${b.ahead}/-${b.behind}`);
      }
    }

    for (const b of ambiguous) {
      openQuestions.push(
        `${b.branchName}: ahead=${b.ahead} behind=${b.behind} — verificar manualmente`,
      );
    }

    const staleCount = merged.length + squashMerged.length;
    const ok = staleCount === 0;

    return {
      ok,
      message: ok
        ? `${allRefs.length} branch(es) — nenhum stale`
        : `${staleCount} stale (${merged.length} merged + ${squashMerged.length} squash-merged) — rode: prismanage github sync cleanup`,
      fix_hint: staleCount > 0
        ? 'prismanage github sync cleanup --dry-run   (adicione --force para incluir squash-merged)'
        : null,
      details,
      open_questions: openQuestions,
    };
  },
};
