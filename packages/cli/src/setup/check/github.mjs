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

import { ghCli } from '../../github/lib/sh.mjs';
import { git } from '../../lib/git.mjs';

// NÃO importar github/lib/config.mjs no topo: ele é fail-loud e LANÇA em
// import-time se repo.owner/githubProject faltar — o que quebraria o LOAD deste
// plugin de diagnóstico. Aqui lemos statusOptions/typeOptions direto do config
// (mesma fonte, sem throw). O fallback review→in_progress é replicado localmente.

export default {
  name: 'setup-check-github',
  description: 'Diagnostica o setup do GitHub (gh auth, scopes, remote, Project)',
  severity: 'error',
  when: ['manual'],

  async run(ctx) {
    const { config, paths } = ctx;
    const repo = config.repo ?? {};
    const owner = repo.owner;
    const name = repo.name;

    // statusOptions/typeOptions lidos direto do config (sem o throw do lib/config).
    const proj = config.githubProject ?? {};
    const STATUS_OPTIONS = { ...(proj.statusOptions ?? {}) };
    // Replica o fallback de github/lib/config.mjs: review vazio → usa in_progress.
    if (!STATUS_OPTIONS.review && STATUS_OPTIONS.in_progress) {
      STATUS_OPTIONS.review = STATUS_OPTIONS.in_progress;
    }
    const TYPE_OPTIONS = proj.typeOptions ?? {};

    const details = [];
    const problems = [];
    const hints = [];
    const ok = (m) => details.push(`✓ ${m}`);
    const bad = (m, hint) => { details.push(`✗ ${m}`); problems.push(m); if (hint) hints.push(hint); };
    const skip = (m) => details.push(`• ${m}`);

    // 0. repo.owner/name presentes no config? (é diagnóstico — REPORTA a ausência
    //    como problema em vez de crashar; sem fallback de projeto alheio.)
    const hasRepoConfig = !!(owner && name);
    if (!hasRepoConfig) {
      bad('repo.owner/name ausente em .prismanage/config.json', 'preencha o bloco repo');
    }

    // 1. gh autenticado + scopes do token
    let scopes = [];
    let authed = false;
    try {
      const status = ghCli(['auth', 'status'], { timeout: 15000 });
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
        const hasScope = scopes.includes(need) || (need === 'read:project' && scopes.includes('project'));
        if (hasScope) ok(`scope '${need}'`);
        else bad(`falta scope '${need}'`, `gh auth refresh -s ${need}`);
      }
    }

    // 3. git remote origin bate com config.repo (só compara se o config tem repo)
    if (hasRepoConfig) {
      try {
        const res = git(['remote', 'get-url', 'origin'], { cwd: paths.root, allowFail: true });
        if (!res.ok) throw new Error(res.stderr);
        const url = res.stdout;
        const m = url.match(/[/:]([^/]+)\/([^/]+?)(?:\.git)?$/);
        const gotOwner = m?.[1];
        const gotName = m?.[2];
        if (gotOwner === owner && gotName === name) {
          ok(`remote origin = ${owner}/${name}`);
        } else {
          bad(`remote origin (${gotOwner}/${gotName}) != config (${owner}/${name})`,
            'ajuste o bloco `repo` em .prismanage/config.json ou o remote');
        }
      } catch {
        bad('git remote origin não encontrado', null);
      }
    } else {
      skip('remote origin: pulado (repo.owner/name ausente no config)');
    }

    // 4. GitHub Project existe com título == nome do repo (precisa read:project)
    let projectNumber = null;
    const hasProjectRead = scopes.includes('read:project') || scopes.includes('project');

    if (authed && hasProjectRead && hasRepoConfig) {
      try {
        const out = ghCli(['project', 'list', '--owner', owner, '--format', 'json'], { timeout: 15000 });
        const projects = JSON.parse(out)?.projects ?? [];
        const match = projects.find((p) => p.title === name);
        if (match) {
          ok(`GitHub Project "${name}" existe (#${match.number})`);
          projectNumber = match.number;
        } else {
          bad(`GitHub Project "${name}" não encontrado`, 'prismanage setup run github');
        }
      } catch {
        bad('falha ao listar GitHub Projects', 'verifique o gh / scope read:project');
      }
    } else if (!hasRepoConfig) {
      skip('GitHub Project: pulado (repo.owner/name ausente no config)');
    } else {
      skip('GitHub Project: pulado (sem scope read:project/project)');
    }

    // 5. Validar IDs de Status e Type contra o projeto real
    if (authed && hasProjectRead && projectNumber) {
      try {
        const fieldsOut = ghCli(['project', 'field-list', String(projectNumber), '--owner', owner, '--format', 'json'], { timeout: 15000 });
        const fields = JSON.parse(fieldsOut)?.fields ?? [];

        // Status
        const statusField = fields.find((f) => f.name === 'Status' && f.type === 'ProjectV2SingleSelectField');
        if (statusField) {
          const actualIds = Object.fromEntries(statusField.options.map((o) => [o.name.toLowerCase().replace(/\s+/g, '_'), o.id]));
          const aliases = { review: 'in_progress' }; // aliases logicos usados pelo fluxo prismanage
          for (const [key, configuredId] of Object.entries(STATUS_OPTIONS)) {
            if (aliases[key]) continue; // alias nao e uma option real do projeto
            const actualId = actualIds[key];
            if (!actualId) {
              bad(`Status '${key}' configurado mas não existe no GitHub Project`, `remova ou renomeie em .prismanage/config.json`);
            } else if (actualId !== configuredId) {
              bad(`Status '${key}': ID configurado (${configuredId}) != ID real (${actualId})`, `atualize .prismanage/config.json`);
            } else {
              ok(`Status '${key}' validado`);
            }
          }
        } else {
          bad('Campo Status não encontrado no GitHub Project');
        }

        // Type
        const typeField = fields.find((f) => f.name === 'Type' && f.type === 'ProjectV2SingleSelectField');
        if (typeField) {
          const actualIds = Object.fromEntries(typeField.options.map((o) => [o.name.toLowerCase().replace(/\s+/g, '_'), o.id]));
          for (const [key, configuredId] of Object.entries(TYPE_OPTIONS)) {
            const actualId = actualIds[key];
            if (!actualId) {
              bad(`Type '${key}' configurado mas não existe no GitHub Project`, `remova ou renomeie em .prismanage/config.json`);
            } else if (actualId !== configuredId) {
              bad(`Type '${key}': ID configurado (${configuredId}) != ID real (${actualId})`, `atualize .prismanage/config.json`);
            } else {
              ok(`Type '${key}' validado`);
            }
          }
        } else if (Object.keys(TYPE_OPTIONS).length > 0) {
          bad('Campo Type não encontrado no GitHub Project, mas typeOptions está configurado', `remova typeOptions de .prismanage/config.json`);
        } else {
          ok('Campo Type não configurado (typeOptions vazio)');
        }
      } catch (err) {
        bad(`falha ao validar campos do GitHub Project: ${err.message}`, 'verifique o gh / scope read:project');
      }
    } else {
      skip('Validação de campos do projeto: pulada (sem scope read:project/project)');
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
