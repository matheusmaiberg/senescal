/**
 * setup/check/repos — Lista repos provisionados + staleness.
 *
 * Comando: prismanage setup check repos [--stale-only]
 *
 * Lê ~/.prismanage/repos.json (registro global de repos que já rodaram
 * `setup run claude`) e compara a versão do prismanage registrada com a versão
 * atual do CLI. Reporta quais repos estão desatualizados.
 *
 * Read-only. severity: 'info' — informativo, não bloqueante.
 */

import { existsSync } from 'node:fs';
import nodePath from 'node:path';
import { readFileSync } from 'node:fs';
import { PACKAGE_ROOT } from '../../_engine/root.mjs';
import { listRegisteredRepos, reposRegistryPath } from '../lib/repos-registry.mjs';

function getCurrentVersion() {
  try {
    return JSON.parse(readFileSync(nodePath.join(PACKAGE_ROOT, 'package.json'), 'utf8')).version;
  } catch {
    return null;
  }
}

export default {
  name: 'setup-check-repos',
  description: 'Lista repos provisionados + staleness (compara versão registrada vs CLI atual)',
  severity: 'info',
  when: ['manual'],

  async run(ctx) {
    const staleOnly = ctx?.args?.flags?.['stale-only'] === true;
    const currentVersion = getCurrentVersion();
    const registryPath = reposRegistryPath();

    if (!existsSync(registryPath)) {
      return {
        ok: true,
        message: 'Nenhum repo registrado ainda — rode `prismanage setup run claude` em pelo menos um repo',
        fix_hint: null,
        details: [`registry: ${registryPath}`],
        open_questions: [],
      };
    }

    const repos = listRegisteredRepos();

    if (repos.length === 0) {
      return {
        ok: true,
        message: 'Registry existe mas está vazio',
        fix_hint: null,
        details: [`registry: ${registryPath}`],
        open_questions: [],
      };
    }

    const details = [];
    let staleCount = 0;
    let missingCount = 0;

    // Header
    if (!staleOnly) {
      details.push(`Repo${' '.repeat(48)} Versão      Status`);
      details.push('─'.repeat(70));
    }

    for (const repo of repos) {
      const repoExists = existsSync(repo.path);
      const isStale = currentVersion && repo.prismanage_version !== currentVersion;

      if (!repoExists) {
        missingCount++;
        if (!staleOnly) {
          details.push(`${repo.name.padEnd(50)} ${repo.prismanage_version.padEnd(12)} ⚠ path não encontrado`);
        }
        continue;
      }

      if (isStale) {
        staleCount++;
        const line = `${repo.name.padEnd(50)} ${repo.prismanage_version.padEnd(12)} ⚠ desatualizado → ${currentVersion}`;
        if (staleOnly || !staleOnly) {
          details.push(line);
        }
      } else if (!staleOnly) {
        details.push(`${repo.name.padEnd(50)} ${repo.prismanage_version.padEnd(12)} ✓ atual`);
      }
    }

    const total = repos.length;
    const upToDate = total - staleCount - missingCount;

    let message;
    if (staleOnly) {
      message = staleCount > 0
        ? `${staleCount} repo(s) desatualizado(s) — rode \`prismanage setup update --all\` para atualizar`
        : 'Todos os repos estão atualizados';
    } else {
      message = `${total} repo(s): ${upToDate} atual(is), ${staleCount} desatualizado(s), ${missingCount} não encontrado(s)`;
    }

    return {
      ok: true,
      message,
      fix_hint: staleCount > 0 ? 'prismanage setup update --all' : null,
      details,
      open_questions: [],
    };
  },
};
