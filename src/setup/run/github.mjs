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

import { execSync } from 'node:child_process';
import { writeFileSync, unlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { updateManageConfig } from '#lib/manage-config';

function sh(cmd) {
  return execSync(cmd, { encoding: 'utf-8', stdio: ['pipe', 'pipe', 'pipe'], timeout: 20000 }).trim();
}
function shJson(cmd) {
  return JSON.parse(sh(cmd) || 'null');
}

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
    const repo = config.repo ?? {};
    const owner = repo.owner ?? 'groufy';
    const name = repo.name ?? 'fimdatrilha.com.br';
    const steps = [];

    // 0. Pré-requisito: scope `project` (read+write)
    let scopes = [];
    try {
      const status = sh('gh auth status');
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
    let project = (shJson(`gh project list --owner ${owner} --format json`)?.projects ?? [])
      .find((p) => p.title === name) ?? null;

    if (project) {
      steps.push(`Project "${name}" encontrado (#${project.number})`);
    } else if (dryRun) {
      steps.push(`[dry-run] criaria o Project "${name}" em ${owner}`);
    } else {
      project = shJson(`gh project create --owner ${owner} --title "${name}" --format json`);
      steps.push(`Project "${name}" criado (#${project.number})`);
    }

    if (dryRun) {
      log.warn('[dry-run] nada gravado. Rode sem --dry-run para aplicar.');
      return { ok: true, dry_run: true, message: `Plano pronto para ${owner}/${name}`, details: steps, steps };
    }

    if (!project?.number) {
      return { ok: false, message: 'Não foi possível resolver/criar o Project', steps };
    }

    // 2. Descobrir IDs: project node-id, repo node-id, fields + options
    const projectId = project.id;
    const repoId = sh(`gh api repos/${owner}/${name} --jq .node_id`);
    const fields = shJson(`gh project field-list ${project.number} --owner ${owner} --format json`)?.fields ?? [];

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

    // 3. Gravar no manage.config.json
    updateManageConfig({ githubProject });
    steps.push('manage.config.json atualizado (bloco githubProject)');

    // 4. Merge settings — só merge commit
    try {
      sh(`gh api repos/${owner}/${name} --method PATCH \
        --field allow_squash_merge=false \
        --field allow_rebase_merge=false \
        --field allow_merge_commit=true`);
      steps.push('Merge settings: só merge commit (squash e rebase desabilitados)');
    } catch {
      steps.push('⚠ Merge settings: falhou (sem permissão de admin?)');
    }

    // 5. Branch protection em master
    const REQUIRED_CHECKS = ['Cloudflare Pages'];
    const protection = {
      required_status_checks: { strict: true, checks: REQUIRED_CHECKS.map((c) => ({ context: c })) },
      enforce_admins: true,
      required_pull_request_reviews: { required_approving_review_count: 0, dismiss_stale_reviews: false },
      restrictions: null,
      required_linear_history: false,
      allow_force_pushes: false,
      allow_deletions: false,
    };
    try {
      const tmpFile = join(tmpdir(), `bp-prismanage.json`);
      writeFileSync(tmpFile, JSON.stringify(protection));
      sh(`gh api repos/${owner}/${name}/branches/master/protection --method PUT --input "${tmpFile}"`);
      unlinkSync(tmpFile);
      steps.push(`Branch protection em master: PR obrigatório + ${REQUIRED_CHECKS.join(', ')} + push direto bloqueado`);
    } catch {
      steps.push('⚠ Branch protection: falhou (sem permissão de admin?)');
    }

    return {
      ok: true,
      dry_run: false,
      message: `GitHub Project "${name}" sincronizado (#${project.number})`,
      details: [
        ...steps,
        `projectId: ${projectId}`,
        `repoId: ${repoId}`,
        `fields: status=${statusField?.id ?? '?'} type=${typeField?.id ?? '?'} startDate=${startField?.id ?? '?'}`,
        '⚠ confira as chaves de statusOptions/typeOptions (derivadas do nome da option)',
      ],
      steps,
    };
  },
};
