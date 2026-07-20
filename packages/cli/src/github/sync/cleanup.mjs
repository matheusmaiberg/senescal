/**
 * github/sync/cleanup.mjs — Deleta branches remotos stale
 *
 * Comando: prismanage github sync cleanup [--force] [--dry-run]
 *
 * Sem flags  : deleta apenas os que git confirma como merged
 * --force    : inclui também squash-merged (ahead=1, padrão squash do GitHub)
 * --dry-run  : lista o que seria deletado sem executar nada
 *
 * Rode prismanage github check branches primeiro para ver o relatório completo.
 */

import { git } from '../../lib/git.mjs';
import { requireToken } from '../lib/github.mjs';
import { PUSH_TIMEOUT_MS } from '../lib/sh.mjs';

const SKIP = new Set(['origin/master', 'origin/HEAD', 'origin/preview']);

export default {
  name: 'github-sync-cleanup',
  description: 'Deleta branches remotos stale (merged; squash-merged com --force)',
  when: ['manual'],
  supports_dry_run: true,

  async run(ctx) {
    const { log, paths, args } = ctx;
    const { dryRun, flags } = args;
    const force = flags.force ?? flags.f ?? false;
    const root = paths.root;

    const auth = requireToken();
    if (!auth.ok) {
      return { ok: false, message: auth.error, fix_hint: 'Execute: gh auth login' };
    }

    log.info('Atualizando refs remotos (fetch --prune)...');
    git(['fetch', '--prune', 'origin'], { cwd: root, allowFail: true });

    const refsRaw = git(
      ['for-each-ref', '--format=%(refname:short)', 'refs/remotes/origin/'],
      { cwd: root },
    ).stdout;
    const allRefs = refsRaw
      .split('\n')
      .map(s => s.trim())
      .filter(Boolean)
      .filter(r => !SKIP.has(r));

    const mergedRaw = git(
      ['branch', '-r', '--merged', 'origin/master'],
      { cwd: root },
    ).stdout;
    const mergedSet = new Set(
      mergedRaw.split('\n').map(s => s.trim()).filter(Boolean),
    );

    const toDelete = [];

    for (const ref of allRefs) {
      const branchName = ref.replace('origin/', '');

      if (mergedSet.has(ref)) {
        toDelete.push({ branchName, reason: 'merged' });
        continue;
      }

      if (force) {
        const ahead = parseInt(
          git(['rev-list', '--count', `origin/master..${ref}`], { cwd: root, allowFail: true }).stdout,
          10,
        ) || 0;
        const behind = parseInt(
          git(['rev-list', '--count', `${ref}..origin/master`], { cwd: root, allowFail: true }).stdout,
          10,
        ) || 0;

        if (ahead === 1 && behind > 10) {
          toDelete.push({ branchName, reason: 'squash-merged (ahead=1)' });
        }
      }
    }

    if (toDelete.length === 0) {
      return {
        ok: true,
        message: force
          ? 'Nenhum branch stale encontrado (merged + squash-merged)'
          : 'Nenhum branch merged encontrado — rode com --force para incluir squash-merged',
        fix_hint: force ? null : 'prismanage github sync cleanup --force --dry-run',
      };
    }

    if (dryRun) {
      return {
        ok: true,
        dry_run: true,
        message: `${toDelete.length} branch(es) seriam deletados`,
        details: toDelete.map(b => `  ${b.branchName.padEnd(42)} [${b.reason}]`),
      };
    }

    const deleted = [];
    const failed = [];

    for (const { branchName, reason } of toDelete) {
      log.info(`Deletando ${branchName} (${reason})...`);
      const result = git(['push', 'origin', '--delete', branchName], { cwd: root, allowFail: true, timeout: PUSH_TIMEOUT_MS });
      if (result.ok) {
        deleted.push(branchName);
      } else {
        failed.push(`${branchName}: ${result.stderr || 'erro desconhecido'}`);
      }
    }

    return {
      ok: failed.length === 0,
      message: `${deleted.length} deletado(s)${failed.length ? `, ${failed.length} com erro` : ''}`,
      details: [
        ...deleted.map(b => `  ✓ ${b}`),
        ...failed.map(f => `  ✗ ${f}`),
      ],
      fix_hint: failed.length ? 'Verifique permissões no repositório GitHub' : null,
    };
  },
};
