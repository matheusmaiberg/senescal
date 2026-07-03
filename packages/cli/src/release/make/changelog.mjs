/**
 * release/make/changelog.mjs — Gera/atualiza o CHANGELOG.md
 *
 * Sem --write: exibe preview da seção que seria adicionada.
 * Com --write: prepend da seção no CHANGELOG.md.
 *
 * Uso:
 *   prismanage release make changelog                   # preview
 *   prismanage release make changelog --write           # escreve
 *   prismanage release make changelog --path packages/cli --write
 */

import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import path from 'node:path';
import { gitFacts, resolveRepo } from '../lib/repo.mjs';
import { detectTarget, getTarget } from '../lib/registry.mjs';
import { resolveTagPrefix } from '../lib/ready.mjs';
import {
  computeBump,
  nextVersion,
  nextPrereleaseVersion,
  renderChangelogSection,
  prependChangelog,
} from '../lib/conventional.mjs';

export default {
  name: 'release-make-changelog',
  description: 'Gera seção de changelog para a próxima versão (preview ou --write)',
  when: ['manual'],
  supports_dry_run: false,
  usage: [
    'prismanage release make changelog                          # preview da seção',
    'prismanage release make changelog --write                  # escreve no CHANGELOG.md',
    'prismanage release make changelog --path packages/cli --write',
  ],

  async run(ctx) {
    const { log, paths, args } = ctx;
    const root = paths.root;

    // Resolve diretório do pacote
    const relPath = args?.flags?.path ?? '.';
    const dir = path.resolve(root, relPath);
    const write = !!(args?.flags?.write);

    // Resolve target para ler versão atual
    const targetSlug = args?.flags?.target;
    let target;
    try {
      target = targetSlug ? getTarget(targetSlug) : detectTarget(dir);
    } catch (err) {
      return {
        ok: false,
        message: err.message,
        fix_hint: 'Use --target npm para especificar o target.',
      };
    }

    const tagPrefix = resolveTagPrefix(root, dir);

    let currentVersion;
    try {
      currentVersion = target.readVersion(dir);
    } catch (err) {
      return {
        ok: false,
        message: `Não foi possível ler a versão atual: ${err.message}`,
      };
    }

    let gitInfo;
    try {
      gitInfo = gitFacts(root, tagPrefix);
    } catch (err) {
      return {
        ok: false,
        message: `Erro ao ler metadados git: ${err.message}`,
      };
    }

    const { commits, lastTag } = gitInfo;

    if (commits.length === 0) {
      return {
        ok: false,
        message: `Nenhum commit desde ${lastTag ?? 'o início'} — changelog vazio`,
        fix_hint: 'Faça ao menos um commit com tipo convencional (feat, fix, etc.).',
      };
    }

    const bump = computeBump(commits);
    const nextVer = nextVersion(currentVersion, bump);
    const today = new Date().toISOString().slice(0, 10);
    const section = renderChangelogSection(nextVer, today, commits);

    if (!write) {
      // Modo preview — apenas exibe a seção
      return {
        ok: true,
        message: `Preview do changelog para v${nextVer} (${commits.length} commit(s), bump: ${bump})`,
        details: section.split('\n'),
        next_command: `prismanage release run pre --path ${relPath}`,
      };
    }

    // Modo escrita
    const changelogPath = path.join(dir, 'CHANGELOG.md');
    const existing = existsSync(changelogPath) ? readFileSync(changelogPath, 'utf-8') : '';
    const updated = prependChangelog(existing, section);
    writeFileSync(changelogPath, updated, 'utf-8');
    log.success(`CHANGELOG.md atualizado em ${changelogPath}`);

    return {
      ok: true,
      message: `CHANGELOG.md atualizado com seção v${nextVer}`,
      details: section.split('\n'),
      next_command: `prismanage release run pre --path ${relPath}`,
    };
  },
};
