/**
 * _engine/status.mjs — Snapshot rápido do estado do repositório para IA
 *
 * prismanage status [--json] [--pretty]
 *
 * Retorna em <200ms:
 *   - branch atual + status git (staged/modified/untracked)
 *   - domínios disponíveis com contagem de checks
 *   - ambientes wrangler detectados no wrangler.toml
 *   - open_questions acumuladas de checks recentes (se --check)
 *   - próxima ação sugerida
 */

import { existsSync } from 'node:fs';
import nodePath from 'node:path';
import { pathToFileURL } from 'node:url';
import { discoverAll } from './discover.mjs';
import { resolveProjectRoot, resolvePaths } from './root.mjs';
import { loadManageConfig } from '../lib/manage-config.mjs';
import { getActiveMilestoneDocPath } from '../github/lib/milestones.mjs';
import { git as runGit } from '../lib/git.mjs';

function git(args) {
  const res = runGit(args, { allowFail: true });
  return res.ok ? res.stdout : '';
}

function parseGitStatus(raw) {
  const lines = raw.split('\n').filter(Boolean);
  return {
    staged:    lines.filter(l => !' ?'.includes(l[0])).length,
    modified:  lines.filter(l => l[1] === 'M').length,
    untracked: lines.filter(l => l.startsWith('??')).length,
    deleted:   lines.filter(l => l[0] === 'D' || l[1] === 'D').length,
    total:     lines.length,
  };
}

export async function getStatus() {
  const startMs = Date.now();

  // ── root/paths (config-driven; nao mais process.cwd() ad-hoc) ──────────────
  const root  = resolveProjectRoot();
  const paths = resolvePaths(root, loadManageConfig());

  // ── git ───────────────────────────────────────────────────────────────────
  const branch     = git(['branch', '--show-current']) || '(detached)';
  const statusRaw  = git(['status', '--short']);
  const gitStats   = parseGitStatus(statusRaw);
  const lastCommit = git(['log', '-1', '--format=%s']);
  const aheadBehind = git(['rev-list', '--count', '--left-right', '@{upstream}...HEAD']) || '0\t0';
  const [behind, ahead] = aheadBehind.split('\t').map(Number);

  // ── plugins por domínio ───────────────────────────────────────────────────
  const allPlugins = await discoverAll();
  const byDomain = {};
  for (const p of allPlugins) {
    if (!byDomain[p.domain]) byDomain[p.domain] = { check: 0, make: 0, sync: 0, run: 0, list: 0 };
    byDomain[p.domain][p.action] = (byDomain[p.domain][p.action] || 0) + 1;
  }

  // ── wrangler environments (lightweight, sem chamar CLI) ─────────────────────
  const wrangler = await detectWranglerEnvironments(paths, branch);

  // ── milestone ativo ─────────────────────────────────────────────────────────
  const activeMilestone = getActiveMilestoneDocPath(root);

  // ── próxima ação sugerida ─────────────────────────────────────────────────
  let next_action = null;
  if (gitStats.staged > 0) {
    next_action = `prismanage docs check conventions --json  # ${gitStats.staged} arquivo(s) staged`;
  } else if (gitStats.modified > 0 || gitStats.untracked > 0) {
    next_action = 'prismanage check content --json  # verificar integridade antes do commit';
  } else {
    next_action = 'prismanage check docs --json  # nenhuma mudança pendente';
  }

  return {
    schema_version: 1,
    ts: new Date().toISOString(),
    duration_ms: Date.now() - startMs,
    git: {
      branch,
      last_commit: lastCommit,
      ahead,
      behind,
      staged:    gitStats.staged,
      modified:  gitStats.modified,
      untracked: gitStats.untracked,
      deleted:   gitStats.deleted,
      clean:     gitStats.total === 0,
    },
    plugins: byDomain,
    wrangler,
    milestone: activeMilestone,
    next_action,
  };
}

// ─── wrangler status helper ──────────────────────────────────────────────────

async function detectWranglerEnvironments(paths, branch) {
  const tomlPath = nodePath.join(paths.app, 'wrangler.toml');
  if (!existsSync(tomlPath)) return null;

  try {
    // paths.scripts == PACKAGE_ROOT, onde env.mjs realmente vive (o CLI e o
    // dono desse modulo, nao o projeto consumidor). [GAP-b]
    const { parseWranglerToml, listEnvironments, deriveUrls, activeEnvFromBranch } =
      await import(pathToFileURL(nodePath.join(paths.scripts, 'src', 'wrangler', 'lib', 'env.mjs')).href);

    const config = parseWranglerToml(tomlPath);
    const envs = listEnvironments(config);
    const urls = deriveUrls(config, branch);
    const active = activeEnvFromBranch(branch);

    return {
      project: config.name || 'fimdatrilha',
      active_environment: active,
      environments: [
        ...envs.map((e) => ({ name: e.name, url: urls[e.name] || '', active: e.name === active })),
        { name: 'dev', url: urls.dev, active: active === 'dev' },
      ],
    };
  } catch {
    return { project: null, error: 'wrangler.toml presente mas não foi possível parseá-lo' };
  }
}
