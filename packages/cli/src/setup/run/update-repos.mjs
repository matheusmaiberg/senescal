/**
 * setup/run/update-repos — Atualiza repos provisionados.
 *
 * Comando: prismanage setup run update-repos [--all | --stale-only | <repo-path>]
 *
 * Lê ~/.prismanage/repos.json e roda `setup run claude --overwrite` em cada repo
 * registrado (ou só nos desatualizados, ou num path específico).
 *
 * Fluxo:
 *   1. Lê o registry global
 *   2. Filtra repos (todos, só stale, ou path específico)
 *   3. Para cada repo: spawn `prismanage setup run claude --overwrite` no path
 *   4. Reporta resultado: "3 atualizados, 1 falhou"
 *
 * Idempotente: pode rodar múltiplas vezes sem efeito colateral.
 */

import { existsSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { listRegisteredRepos, getStaleRepos, registerRepo } from '../lib/repos-registry.mjs';
import { PACKAGE_ROOT } from '../../_engine/root.mjs';
import { readFileSync } from 'node:fs';
import nodePath from 'node:path';

function getCurrentVersion() {
  try {
    return JSON.parse(readFileSync(nodePath.join(PACKAGE_ROOT, 'package.json'), 'utf8')).version;
  } catch {
    return null;
  }
}

function runSetupClaude(repoPath, dryRun) {
  const args = ['setup', 'run', 'claude', '--overwrite'];
  if (dryRun) args.push('--dry-run');

  const result = spawnSync('prismanage', args, {
    cwd: repoPath,
    shell: true,
    encoding: 'utf8',
    timeout: 120_000, // 2 min por repo
  });

  return {
    ok: result.status === 0,
    stdout: result.stdout || '',
    stderr: result.stderr || '',
  };
}

export default {
  name: 'setup-run-update-repos',
  description: 'Atualiza repos provisionados (roda `setup run claude --overwrite` em cada repo registrado)',
  when: ['manual'],
  supports_dry_run: true,

  async run(ctx) {
    const { args, log } = ctx;
    const dryRun = !!args.dryRun;
    const all = args.flags?.all === true;
    const staleOnly = args.flags?.['stale-only'] === true;
    const positional = args.positional?.[0]; // path específico

    const currentVersion = getCurrentVersion();
    const details = [];
    const steps = [];

    // Determina quais repos atualizar
    let reposToUpdate;
    if (positional) {
      // Path específico
      const repo = listRegisteredRepos().find(r => r.path === positional);
      if (!repo) {
        return {
          ok: false,
          message: `Repo "${positional}" não está registrado`,
          fix_hint: 'use `--all` para atualizar todos, ou rode `setup run claude` neste repo primeiro',
          details: [],
          steps: [],
          open_questions: [],
        };
      }
      reposToUpdate = [repo];
    } else if (staleOnly) {
      reposToUpdate = getStaleRepos(currentVersion);
    } else if (all) {
      reposToUpdate = listRegisteredRepos();
    } else {
      return {
        ok: false,
        message: 'Especifique --all, --stale-only, ou <repo-path>',
        fix_hint: 'prismanage setup run update-repos --all',
        details: [],
        steps: [],
        open_questions: [],
      };
    }

    if (reposToUpdate.length === 0) {
      return {
        ok: true,
        message: staleOnly ? 'Todos os repos estão atualizados' : 'Nenhum repo registrado',
        fix_hint: null,
        details: [],
        steps: [],
        open_questions: [],
      };
    }

    details.push(`${dryRun ? '[dry-run] ' : ''}Atualizando ${reposToUpdate.length} repo(s)...`);

    let successCount = 0;
    let failCount = 0;

    for (const repo of reposToUpdate) {
      if (!existsSync(repo.path)) {
        details.push(`✗ ${repo.name}: path não encontrado (${repo.path})`);
        failCount++;
        continue;
      }

      steps.push(`Atualizando ${repo.name}...`);
      const result = runSetupClaude(repo.path, dryRun);

      if (result.ok) {
        successCount++;
        details.push(`✓ ${repo.name}: atualizado`);

        // Atualiza o registry (exceto em dry-run)
        if (!dryRun) {
          registerRepo(repo.path, {
            owner: repo.owner,
            name: repo.name,
            prismanage_version: currentVersion,
          });
        }
      } else {
        failCount++;
        details.push(`✗ ${repo.name}: falhou`);
        if (result.stderr) {
          details.push(`  ${result.stderr.split('\n')[0]}`);
        }
      }
    }

    const message = dryRun
      ? `[dry-run] ${reposToUpdate.length} repo(s) seriam atualizados`
      : `${successCount} repo(s) atualizado(s), ${failCount} falha(s)`;

    return {
      ok: failCount === 0,
      message,
      fix_hint: failCount > 0 ? 'rode `setup run claude --overwrite` manualmente no repo que falhou' : null,
      details,
      steps,
      open_questions: [],
    };
  },
};
