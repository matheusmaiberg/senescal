/**
 * _engine/status.mjs — Snapshot rápido do estado do repositório para IA
 *
 * prismanage status [--json] [--pretty]
 *
 * Retorna em <200ms:
 *   - branch atual + status git (staged/modified/untracked)
 *   - domínios disponíveis com contagem de checks
 *   - open_questions acumuladas de checks recentes (se --check)
 *   - próxima ação sugerida
 */

import { execSync } from 'node:child_process';
import { discoverAll } from './discover.mjs';

function git(cmd) {
  try {
    return execSync(cmd, { encoding: 'utf-8', stdio: ['pipe', 'pipe', 'pipe'] }).trim();
  } catch { return ''; }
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

  // ── git ───────────────────────────────────────────────────────────────────
  const branch     = git('git branch --show-current') || '(detached)';
  const statusRaw  = git('git status --short');
  const gitStats   = parseGitStatus(statusRaw);
  const lastCommit = git('git log -1 --format=%s');
  const aheadBehind = git('git rev-list --count --left-right @{upstream}...HEAD 2>/dev/null') || '0\t0';
  const [behind, ahead] = aheadBehind.split('\t').map(Number);

  // ── plugins por domínio ───────────────────────────────────────────────────
  const allPlugins = await discoverAll();
  const byDomain = {};
  for (const p of allPlugins) {
    if (!byDomain[p.domain]) byDomain[p.domain] = { check: 0, make: 0, sync: 0, run: 0, list: 0 };
    byDomain[p.domain][p.action] = (byDomain[p.domain][p.action] || 0) + 1;
  }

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
    next_action,
  };
}
