/**
 * release/lib/pipeline.mjs — Pipeline completo de release
 *
 * Orquestra o fluxo: prontidão → testes → versão → changelog → commit/tag
 * → publish → push → GitHub Release.
 *
 * Em modo dry-run retorna o plano sem executar nada a partir do passo 2.
 */

import { readFileSync, writeFileSync, existsSync, unlinkSync } from 'node:fs';
import { join } from 'node:path';
import os from 'node:os';
import path from 'node:path';
import { sh, ghCli } from '../../github/lib/sh.mjs';
import { resolveNpmToken } from '../../lib/tokens.mjs';
import { validateReadiness, resolveTagPrefix } from './ready.mjs';
import { detectTarget, getTarget } from './registry.mjs';
import { gitFacts } from './repo.mjs';
import {
  nextVersion,
  nextPrereleaseVersion,
  renderChangelogSection,
  prependChangelog,
} from './conventional.mjs';

const NPM = process.platform === 'win32' ? 'npm.cmd' : 'npm';

// ─── runReleasePipeline ───────────────────────────────────────────────────────

/**
 * Executa o pipeline de release.
 *
 * @param {object} ctx — contexto do plugin { log, paths, config, args }
 * @param {{
 *   channel: 'stable'|'pre',
 *   dir: string,
 *   targetSlug?: string,
 *   versionOverride?: string,
 *   skipTests?: boolean,
 * }} opts
 * @returns {Promise<{ ok: boolean, message: string, details?: string[], next_command?: string, fix_hint?: string }>}
 */
export async function runReleasePipeline(ctx, { channel, dir, targetSlug, versionOverride, skipTests }) {
  const { log, paths, args } = ctx;
  const root = paths.root;
  const dryRun = args?.dryRun ?? false;

  // ── 1. Resolve target ────────────────────────────────────────────────────────
  let target;
  try {
    target = targetSlug ? getTarget(targetSlug) : detectTarget(dir);
  } catch (err) {
    return { ok: false, message: err.message };
  }

  const tagPrefix = resolveTagPrefix(root, dir);

  // ── 1b. Prontidão ────────────────────────────────────────────────────────────
  const { ok: ready, problems, facts } = validateReadiness({ root, dir, target, channel });

  if (!ready) {
    return {
      ok: false,
      message: `Release bloqueado — ${problems.length} problema(s) encontrado(s)`,
      details: problems,
      fix_hint: 'Corrija todos os problemas listados acima antes de tentar o release.',
    };
  }

  const { branch, currentVersion } = facts;
  const bump = facts.suggestedBump;

  // Calcula versão
  let version;
  if (versionOverride) {
    version = versionOverride;
  } else if (channel === 'pre') {
    version = nextPrereleaseVersion(currentVersion, bump);
  } else {
    version = nextVersion(currentVersion, bump);
  }

  const tag = `${tagPrefix}${version}`;
  const today = new Date().toISOString().slice(0, 10);

  // ── Dry-run: retorna plano sem executar ──────────────────────────────────────
  if (dryRun) {
    const freshGit = gitFacts(root, tagPrefix);
    const changelogPreview = renderChangelogSection(version, today, freshGit.commits);
    const relPath = path.relative(root, dir) || '.';

    return {
      ok: true,
      message: `[dry-run] Plano de release ${channel} — v${version}`,
      details: [
        `versão atual: ${currentVersion}`,
        `bump: ${bump}`,
        `nova versão: ${version}`,
        `tag: ${tag}`,
        `branch: ${branch}`,
        `commits releasáveis: ${facts.commitCount}`,
        '',
        '── changelog preview ──',
        ...changelogPreview.split('\n'),
      ],
      next_command: `prismanage release run ${channel === 'pre' ? 'pre' : 'publish'} --path ${relPath}`,
    };
  }

  // ── 2. Testes ────────────────────────────────────────────────────────────────
  if (skipTests) {
    log.warn('testes ignorados via --skip-tests — não recomendado para releases estáveis');
  } else {
    log.info('Executando testes…');
    try {
      sh(NPM, ['test'], { cwd: dir, timeout: 300_000 });
      log.success('testes passaram');
    } catch (err) {
      const lines = err.message.split('\n');
      // Retorna as últimas 30 linhas do output para diagnóstico
      const tail = lines.slice(-30);
      return {
        ok: false,
        message: 'Testes falharam — release abortado',
        details: tail,
        fix_hint: 'Corrija os testes antes de lançar.',
      };
    }
  }

  // ── 3. Versão confirmada ──────────────────────────────────────────────────────
  log.info(`Nova versão: ${currentVersion} → ${version} (bump: ${bump})`);

  // ── 4. Changelog ─────────────────────────────────────────────────────────────
  // Busca commits frescos para o changelog (estado após os testes)
  const freshGit = gitFacts(root, tagPrefix);
  const changelogSection = renderChangelogSection(version, today, freshGit.commits);

  const changelogPath = join(dir, 'CHANGELOG.md');
  const existingChangelog = existsSync(changelogPath)
    ? readFileSync(changelogPath, 'utf-8')
    : '';
  const newChangelog = prependChangelog(existingChangelog, changelogSection);
  writeFileSync(changelogPath, newChangelog, 'utf-8');
  log.success('CHANGELOG.md atualizado');

  // ── 5. Atualiza versão no manifesto ──────────────────────────────────────────
  target.writeVersion(dir, version);
  log.success(`versão escrita: ${version}`);

  // ── 6. Git commit + tag ──────────────────────────────────────────────────────
  const pkgJsonPath = join(dir, 'package.json');
  sh('git', ['add', pkgJsonPath, changelogPath], { cwd: root });
  sh('git', ['commit', '-m', `chore(release): ${target.slug} v${version}`], { cwd: root });
  sh('git', ['tag', '-a', tag, '-m', tag], { cwd: root });
  log.success(`tag criada: ${tag}`);

  // ── 7. Publish ───────────────────────────────────────────────────────────────
  const npmToken = resolveNpmToken(root);
  if (!npmToken) {
    const rollback = `git tag -d ${tag} && git reset --hard HEAD~1`;
    return {
      ok: false,
      message: 'NPM_TOKEN não encontrado — publish abortado',
      fix_hint: `Adicione NPM_TOKEN ao .env e tente novamente. Rollback local: ${rollback}`,
      details: [
        `ATENÇÃO: tag ${tag} e commit foram criados localmente mas NÃO pushados.`,
        `Para desfazer: ${rollback}`,
      ],
    };
  }

  const npmChannel = channel === 'pre' ? 'next' : 'latest';

  try {
    target.build(dir, log);
    const publishResult = target.publish(dir, {
      version,
      channel: npmChannel,
      npmToken,
      dryRun: false,
      log,
    });

    if (!publishResult.published) {
      throw new Error('publish retornou published: false em modo não-dry-run');
    }
  } catch (err) {
    const rollback = `git tag -d ${tag} && git reset --hard HEAD~1`;
    return {
      ok: false,
      message: `Falha ao publicar no registry: ${err.message.split('\n')[0]}`,
      fix_hint: `Nada foi pushado. Para desfazer localmente: ${rollback}`,
      details: [
        `ATENÇÃO: tag ${tag} e commit foram criados localmente mas NÃO pushados.`,
        `Erro completo: ${err.message}`,
        `Rollback: ${rollback}`,
      ],
    };
  }

  // ── 8. Push ───────────────────────────────────────────────────────────────────
  sh('git', ['push', 'origin', branch, '--follow-tags'], { cwd: root });
  log.success(`branch e tag pushados para origin`);

  // ── 9. GitHub Release ─────────────────────────────────────────────────────────
  const tmpNotes = path.join(os.tmpdir(), `prismanage-release-notes-${Date.now()}.md`);
  try {
    writeFileSync(tmpNotes, changelogSection, 'utf-8');

    const releaseArgs = [
      'release', 'create',
      tag,
      '--title', tag,
      '--notes-file', tmpNotes,
    ];
    if (channel === 'pre') releaseArgs.push('--prerelease');

    const releaseUrl = ghCli(releaseArgs, { cwd: root, timeout: 30_000 });

    // ── 10. Resposta com next_command ─────────────────────────────────────────
    const pkgName = readPkgName(dir);
    const relPath = path.relative(root, dir) || '.';
    const nextCommand = channel === 'pre'
      ? `valide: npm i -g ${pkgName}@next · depois: prismanage release run publish --path ${relPath}`
      : releaseUrl.trim();

    return {
      ok: true,
      message: `Release ${channel} ${tag} publicado com sucesso`,
      details: [
        `versão: ${version}`,
        `tag: ${tag}`,
        `canal npm: ${npmChannel}`,
        `GitHub Release: ${releaseUrl.trim()}`,
      ],
      next_command: nextCommand,
      tag,
      version,
    };
  } catch (err) {
    // Push e publish já ocorreram — apenas avisa sobre a release no GitHub
    return {
      ok: true,
      message: `Release ${tag} publicado no npm, mas falhou ao criar GitHub Release`,
      fix_hint: `Crie manualmente: gh release create ${tag} --title ${tag} --notes "..."`,
      details: [`Erro GitHub Release: ${err.message.split('\n')[0]}`],
      tag,
      version,
    };
  } finally {
    // Garante remoção do arquivo temporário
    try { unlinkSync(tmpNotes); } catch { /* ignorado */ }
  }
}

// ─── helpers ──────────────────────────────────────────────────────────────────

function readPkgName(dir) {
  try {
    const pkg = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf-8'));
    return pkg.name ?? 'package';
  } catch {
    return 'package';
  }
}
