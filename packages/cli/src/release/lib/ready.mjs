/**
 * release/lib/ready.mjs — Gate de prontidão para release
 *
 * Agrega TODOS os problemas de uma vez (não para no primeiro erro).
 * Consumida por release/check/ready e indiretamente por release/lib/pipeline.
 */

import path from 'node:path';
import { checkGh, checkNpm } from '../../lib/tokens.mjs';
import { ghCli } from '../../github/lib/sh.mjs';
import { resolveRepo, gitFacts } from './repo.mjs';
import { computeBump, nextVersion, nextPrereleaseVersion } from './conventional.mjs';
import { checkInstalledAgentsSync, isDogfoodCliRelease } from './agents-sync.mjs';

// ─── tagPrefix ────────────────────────────────────────────────────────────────

/**
 * Determina o prefixo de tag para o diretório dado.
 *   raiz do repo    → 'v'
 *   pacote aninhado → '<basename>-v'  (ex.: packages/cli → 'cli-v')
 *
 * @param {string} root — raiz do repositório (absoluto)
 * @param {string} dir  — diretório do pacote (absoluto)
 * @returns {string}
 */
export function resolveTagPrefix(root, dir) {
  const resolved = path.resolve(dir);
  const resolvedRoot = path.resolve(root);
  if (resolved === resolvedRoot) return 'v';
  return `${path.basename(resolved)}-v`;
}

// ─── validateReadiness ────────────────────────────────────────────────────────

/**
 * Valida se o estado atual permite um release.
 * Agrega TODOS os problemas — não para no primeiro.
 *
 * @param {{
 *   root: string,
 *   dir: string,
 *   target: import('./contracts/ReleaseTarget.mjs').ReleaseTarget,
 *   channel: 'stable'|'pre',
 * }} opts
 * @returns {{
 *   ok: boolean,
 *   problems: string[],
 *   facts: {
 *     repo: { owner: string, name: string },
 *     branch: string,
 *     lastTag: string|null,
 *     commitCount: number,
 *     currentVersion: string,
 *     suggestedBump: string|null,
 *     suggestedVersion: string|null,
 *     suggestedPreVersion: string|null,
 *   },
 * }}
 */
export function validateReadiness({ root, dir, target, channel: _channel }) {
  const problems = [];
  const tagPrefix = resolveTagPrefix(root, dir);

  // ── 1. Metadados git ────────────────────────────────────────────────────────
  let facts = {
    repo: null,
    branch: null,
    lastTag: null,
    commitCount: 0,
    currentVersion: null,
    suggestedBump: null,
    suggestedVersion: null,
    suggestedPreVersion: null,
  };

  let gitInfo;
  try {
    gitInfo = gitFacts(root, tagPrefix);
  } catch (err) {
    problems.push(`falha ao ler metadados git: ${err.message}`);
    return { ok: false, problems, facts };
  }

  const { branch, defaultBranch, clean, ahead, behind, commits, lastTag } = gitInfo;

  if (!clean) problems.push('árvore git suja — faça commit ou stash das mudanças antes de lançar');
  if (branch !== defaultBranch) problems.push(`branch atual "${branch}" ≠ branch padrão "${defaultBranch}" — faça checkout da branch principal`);
  if (behind > 0) problems.push(`branch está ${behind} commit(s) atrás do remote — faça git pull`);
  if (ahead > 0) problems.push(`commits não pushados: ${ahead} — faça git push antes de lançar (a tag precisa apontar para commit publicado)`);

  // ── 2. Tokens ───────────────────────────────────────────────────────────────
  const ghCheck = checkGh();
  if (!ghCheck.ok) {
    problems.push(`gh não autenticado: ${ghCheck.detail}${ghCheck.fix ? ` — ${ghCheck.fix}` : ''}`);
  }

  const npmCheck = checkNpm(root, { optional: false });
  if (!npmCheck.ok) {
    problems.push(`npm token inválido: ${npmCheck.detail}${npmCheck.fix ? ` — ${npmCheck.fix}` : ''}`);
  }

  // ── 3. Repositório GitHub ───────────────────────────────────────────────────
  let repo = null;
  try {
    repo = resolveRepo(root);
    // Verifica se o repositório tem descrição no GitHub
    try {
      const desc = ghCli(
        ['api', `repos/${repo.owner}/${repo.name}`, '--jq', '.description // ""'],
        { timeout: 15_000 }
      );
      if (!desc || !desc.trim()) {
        problems.push(
          `repositório sem descrição no GitHub — gh repo edit --description '...'`
        );
      }
    } catch (err) {
      problems.push(`falha ao verificar descrição do repositório: ${err.message.split('\n')[0]}`);
    }
  } catch (err) {
    problems.push(`não foi possível resolver repositório GitHub: ${err.message}`);
  }

  // ── 4. Manifesto do target ──────────────────────────────────────────────────
  const manifestProblems = target.validateManifest(dir);
  problems.push(...manifestProblems);

  // ── Agents-sync (dogfood): só se aplica ao target `npm` do próprio CLI
  // releasado a partir da raiz DESTE repositório (release-ops/f1, RO-007) ────
  if (isDogfoodCliRelease({ root, dir, target })) {
    problems.push(...checkInstalledAgentsSync(root, { dir }));
  }

  // ── 5. Commits releasáveis ──────────────────────────────────────────────────
  if (commits.length === 0) {
    const since = lastTag ? `desde ${lastTag}` : 'no histórico';
    problems.push(`nenhum commit ${since} — nada a lançar`);
  }

  // ── Cálculo de facts ────────────────────────────────────────────────────────
  let currentVersion = null;
  try {
    currentVersion = target.readVersion(dir);
  } catch {
    // já será reportado pelo validateManifest
  }

  const suggestedBump = computeBump(commits);
  let suggestedVersion = null;
  let suggestedPreVersion = null;

  if (currentVersion && suggestedBump) {
    try {
      suggestedVersion = nextVersion(currentVersion, suggestedBump);
      suggestedPreVersion = nextPrereleaseVersion(currentVersion, suggestedBump);
    } catch {
      // versão inválida — já capturada em validateManifest
    }
  }

  facts = {
    repo,
    branch,
    lastTag,
    commitCount: commits.length,
    currentVersion,
    suggestedBump,
    suggestedVersion,
    suggestedPreVersion,
  };

  return {
    ok: problems.length === 0,
    problems,
    facts,
  };
}
