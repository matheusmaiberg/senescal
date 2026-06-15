/**
 * setup/check/github — Diagnostica o setup do GitHub para este repo.
 *
 * Comando: prismanage setup check github
 *
 * Read-only (não muta nada), mas FAZ I/O de diagnóstico (gh CLI / rede) —
 * diferente dos checks de conteúdo/build que são puros. Cada sub-checagem é
 * independente e fácil de expandir (basta somar um bloco em `details`/`problems`).
 *
 * severity: 'error' — pendência aqui bloqueia o fluxo de github do prismanage.
 */

import { execSync } from 'node:child_process';

function sh(cmd, cwd) {
  return execSync(cmd, {
    encoding: 'utf-8',
    cwd,
    stdio: ['pipe', 'pipe', 'pipe'],
    timeout: 15000,
  }).trim();
}

export default {
  name: 'setup-check-github',
  description: 'Diagnostica o setup do GitHub (gh auth, scopes, remote, Project)',
  severity: 'error',
  when: ['manual'],

  async run(ctx) {
    const { config, paths } = ctx;
    const repo = config.repo ?? {};
    const owner = repo.owner ?? 'groufy';
    const name = repo.name ?? 'fimdatrilha.com.br';

    const details = [];
    const problems = [];
    const hints = [];
    const ok = (m) => details.push(`✓ ${m}`);
    const bad = (m, hint) => { details.push(`✗ ${m}`); problems.push(m); if (hint) hints.push(hint); };
    const skip = (m) => details.push(`• ${m}`);

    // 1. gh autenticado + scopes do token
    let scopes = [];
    let authed = false;
    try {
      const status = sh('gh auth status');
      authed = true;
      const m = status.match(/Token scopes:\s*(.+)/i);
      if (m) scopes = m[1].split(',').map((s) => s.trim().replace(/['"]/g, ''));
      ok(`gh autenticado (scopes: ${scopes.join(', ') || '?'})`);
    } catch {
      bad('gh não autenticado', 'gh auth login');
    }

    // 2. scopes necessários
    if (authed) {
      for (const need of ['repo', 'read:project', 'workflow']) {
        if (scopes.includes(need)) ok(`scope '${need}'`);
        else bad(`falta scope '${need}'`, `gh auth refresh -s ${need}`);
      }
    }

    // 3. git remote origin bate com config.repo
    try {
      const url = sh('git remote get-url origin', paths.root);
      const m = url.match(/[/:]([^/]+)\/([^/]+?)(?:\.git)?$/);
      const gotOwner = m?.[1];
      const gotName = m?.[2];
      if (gotOwner === owner && gotName === name) {
        ok(`remote origin = ${owner}/${name}`);
      } else {
        bad(`remote origin (${gotOwner}/${gotName}) != config (${owner}/${name})`,
          'ajuste o bloco `repo` em manage.config.json ou o remote');
      }
    } catch {
      bad('git remote origin não encontrado', null);
    }

    // 4. GitHub Project existe com título == nome do repo (precisa read:project)
    if (authed && scopes.includes('read:project')) {
      try {
        const out = sh(`gh project list --owner ${owner} --format json`);
        const projects = JSON.parse(out)?.projects ?? [];
        const match = projects.find((p) => p.title === name);
        if (match) ok(`GitHub Project "${name}" existe (#${match.number})`);
        else bad(`GitHub Project "${name}" não encontrado`, 'prismanage setup run github');
      } catch {
        bad('falha ao listar GitHub Projects', 'verifique o gh / scope read:project');
      }
    } else {
      skip('GitHub Project: pulado (sem scope read:project)');
    }

    return {
      ok: problems.length === 0,
      message: problems.length === 0
        ? `Setup GitHub ok (${owner}/${name})`
        : `${problems.length} pendência(s) no setup GitHub`,
      fix_hint: hints[0] ?? null,
      details,
      open_questions: [],
    };
  },
};
