/**
 * setup/run/github — Provisiona/sincroniza o GitHub deste repo.
 *
 * Comando: prismanage setup run github [--dry-run]
 *
 * Resolve o GitHub Project pelo título (= nome do repo); cria se não existir;
 * descobre os IDs reais (project node-id, repo node-id, field IDs, option IDs)
 * e GRAVA no manage.config.json (bloco githubProject). Fecha o loop dos IDs
 * stale herdados do projeto antigo.
 *
 * Requer `gh` autenticado com scope `project` (read+write). --dry-run não muta.
 */

import { spawnSync } from 'node:child_process';
import { updateManageConfig } from '#lib/manage-config';
import { ghCli } from '../../github/lib/sh.mjs';
import { applyMergeSettings, applyBranchProtection, PROTECTED_BRANCH } from '../lib/branch-protection.mjs';

// Views a criar manualmente (API não suporta criação de views em Projects v2)
const PROJECT_VIEWS = [
  {
    name: 'Board',
    layout: 'Board',
    group_by: 'Status',
    fields: 'Title, Assignees, Labels',
    description: 'Visão diária — o que está rolando agora?',
  },
  {
    name: 'Backlog',
    layout: 'Table',
    filter: 'Status = Todo',
    sort: 'Created ↑',
    fields: 'Title, Labels, Assignees, Linked pull requests',
    description: 'O que ainda precisa ser feito?',
  },
  {
    name: 'Em andamento & entregue',
    layout: 'Table',
    filter: 'Status = In Progress OR Done',
    sort: 'Updated ↓',
    fields: 'Title, Status, Linked pull requests, Reviewers, Closed',
    description: 'O que foi entregue recentemente e o que está em review?',
  },
];

/** Normaliza o nome de uma option em chave (ex.: "In progress" → "in_progress"). */
function optKey(name) {
  return String(name).toLowerCase().trim().replace(/\s+/g, '_').replace(/[^a-z0-9_]/g, '');
}

export default {
  name: 'setup-run-github',
  description: 'Resolve/cria o GitHub Project pelo nome e grava os IDs reais no config',
  when: ['manual'],
  supports_dry_run: true,

  async run(ctx) {
    const { log, config, args } = ctx;
    const { dryRun } = args;
    // Checks obrigatórios da branch protection são POR REPO (config); vazio = só
    // PR + sem push direto. --skip-protection cria o Project sem tocar na proteção
    // (útil em repo CLI/lib em desenvolvimento ativo com commits diretos).
    const skipProtection = args.flags?.['skip-protection'] === true;
    const requiredChecks = config.setup?.requiredChecks ?? [];
    const repo = config.repo ?? {};
    const owner = repo.owner;
    const name = repo.name;
    const steps = [];

    // Este plugin GRAVA IDs descobertos no config — owner/name precisam existir
    // de entrada. Guard fail-loud inline (sem importar github/lib/config, que
    // lança em import-time e derrubaria o discover do plugin).
    if (!owner || !name) {
      return {
        ok: false,
        message: 'repo.owner/name ausente em .prismanage/config.json',
        fix_hint: 'preencha o bloco repo e rode prismanage setup check github',
        steps,
      };
    }

    // 0. Pré-requisito: scope `project` (read+write)
    let scopes = [];
    try {
      const status = ghCli(['auth', 'status'], { timeout: 15000 });
      const m = status.match(/Token scopes:\s*(.+)/i);
      if (m) scopes = m[1].split(',').map((s) => s.trim().replace(/['"]/g, ''));
    } catch {
      return { ok: false, message: 'gh não autenticado', fix_hint: 'gh auth login', steps };
    }
    if (!scopes.includes('project')) {
      return {
        ok: false,
        message: 'Falta o scope `project` (read+write) para criar/ler o GitHub Project',
        fix_hint: 'gh auth refresh -s project',
        details: [`scopes atuais: ${scopes.join(', ') || '?'}`],
        steps,
      };
    }

    // 1. Resolver o Project pelo título (= nome do repo)
    let project = null;
    try {
      const list = JSON.parse(ghCli(['project', 'list', '--owner', owner, '--format', 'json'], { timeout: 15000 }) || 'null');
      project = (list?.projects ?? []).find((p) => p.title === name) ?? null;
    } catch {
      project = null;
    }

    if (project) {
      steps.push(`Project "${name}" encontrado (#${project.number})`);
    } else if (dryRun) {
      steps.push(`[dry-run] criaria o Project "${name}" em ${owner}`);
    } else {
      project = JSON.parse(ghCli(['project', 'create', '--owner', owner, '--title', name, '--format', 'json'], { timeout: 15000 }) || 'null');
      steps.push(`Project "${name}" criado (#${project.number})`);
    }

    if (dryRun) {
      const projectUrl = `https://github.com/orgs/${owner}/projects/1`;
      const viewInstructions = PROJECT_VIEWS.map((v, i) => {
        const lines = [`  View ${i + 1} — ${v.name} (${v.description})`];
        lines.push(`    Layout : ${v.layout}`);
        if (v.group_by) lines.push(`    Agrupar : ${v.group_by}`);
        if (v.filter)   lines.push(`    Filtro  : ${v.filter}`);
        if (v.sort)     lines.push(`    Ordenar : ${v.sort}`);
        lines.push(`    Campos  : ${v.fields}`);
        return lines.join('\n');
      });
      steps.push(applyMergeSettings(owner, name, { dryRun: true }).message);
      steps.push(
        skipProtection
          ? '[dry-run] branch protection: PULADA (--skip-protection)'
          : applyBranchProtection(owner, name, PROTECTED_BRANCH, { dryRun: true, checks: requiredChecks }).message,
      );
      steps.push(
        `📋 Configure as ${PROJECT_VIEWS.length} views manualmente em:\n` +
        `   ${projectUrl}\n\n` +
        viewInstructions.join('\n\n')
      );
      log.warn('[dry-run] nada gravado. Rode sem --dry-run para aplicar.');
      return { ok: true, dry_run: true, message: `Plano pronto para ${owner}/${name}`, details: steps, steps };
    }

    if (!project?.number) {
      return { ok: false, message: 'Não foi possível resolver/criar o Project', steps };
    }

    // 2. Descobrir IDs: project node-id, repo node-id, fields + options
    const projectId = project.id;
    const repoId = ghCli(['api', `repos/${owner}/${name}`, '--jq', '.node_id'], { timeout: 15000 });
    const fields = JSON.parse(ghCli(['project', 'field-list', String(project.number), '--owner', owner, '--format', 'json'], { timeout: 15000 }) || 'null')?.fields ?? [];

    const byName = (n) => fields.find((f) => String(f.name).toLowerCase() === n);
    const statusField = byName('status');
    const typeField = byName('type');
    const startField = byName('start date');

    const optionsMap = (field) =>
      Object.fromEntries((field?.options ?? []).map((o) => [optKey(o.name), o.id]));

    const githubProject = {
      number: project.number,
      projectId,
      repoId,
      statusFieldId: statusField?.id,
      typeFieldId: typeField?.id,
      startDateFieldId: startField?.id,
      statusOptions: optionsMap(statusField),
      typeOptions: optionsMap(typeField),
    };

    // 3. Gravar em .prismanage/config.json
    updateManageConfig({ githubProject });
    steps.push('.prismanage/config.json atualizado (bloco githubProject)');

    // 4. Merge settings + branch protection (via lib compartilhada)
    steps.push(applyMergeSettings(owner, name).message);
    steps.push(
      skipProtection
        ? 'Branch protection: PULADA (--skip-protection — rode `setup create github-branch-protection` quando quiser)'
        : applyBranchProtection(owner, name, PROTECTED_BRANCH, { checks: requiredChecks }).message,
    );

    // 6. Views — API não suporta criação; guiar o usuário e abrir no browser
    const projectUrl = `https://github.com/orgs/${owner}/projects/${project.number}`;
    const viewInstructions = PROJECT_VIEWS.map((v, i) => {
      const lines = [`  View ${i + 1} — ${v.name} (${v.description})`];
      lines.push(`    Layout : ${v.layout}`);
      if (v.group_by) lines.push(`    Agrupar : ${v.group_by}`);
      if (v.filter)   lines.push(`    Filtro  : ${v.filter}`);
      if (v.sort)     lines.push(`    Ordenar : ${v.sort}`);
      lines.push(`    Campos  : ${v.fields}`);
      return lines.join('\n');
    });

    steps.push(
      `📋 Configure as ${PROJECT_VIEWS.length} views manualmente em:\n` +
      `   ${projectUrl}\n\n` +
      viewInstructions.join('\n\n')
    );

    // Tenta abrir o browser (falha silenciosa se não tiver display)
    try {
      spawnSync('gh', ['project', 'view', String(project.number), '--owner', owner, '--web'], {
        stdio: 'ignore',
        timeout: 5000,
        env: { ...process.env, LC_ALL: 'C', LANG: 'C' },
      });
    } catch { /* sem display ou gh sem web — ignora */ }

    return {
      ok: true,
      dry_run: false,
      message: `GitHub Project "${name}" sincronizado (#${project.number})`,
      details: [
        ...steps,
        `projectId: ${projectId}`,
        `repoId: ${repoId}`,
        `fields: status=${statusField?.id ?? '?'} type=${typeField?.id ?? '?'} startDate=${startField?.id ?? '?'}`,
      ],
      open_questions: [
        `Criou as 3 views em ${projectUrl}?`,
      ],
      steps,
    };
  },
};
