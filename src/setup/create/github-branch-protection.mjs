/**
 * setup/create/github-branch-protection — Configura proteção de branch e merge settings.
 *
 * Comando: prismanage setup create github-branch-protection [--dry-run]
 *
 * O que faz:
 *   1. Desabilita squash merge e rebase merge (só merge commit permitido)
 *   2. Cria/atualiza branch protection em `master`:
 *      - Exige PR antes do merge
 *      - Exige todos os checks passando (Cloudflare Pages)
 *      - Bloqueia push direto (inclusive de admins)
 *
 * Requer `gh` autenticado com scope `repo`.
 */

import { execSync } from 'node:child_process';

function sh(cmd) {
  return execSync(cmd, { encoding: 'utf-8', stdio: ['pipe', 'pipe', 'pipe'], timeout: 20000 }).trim();
}

// Checks conhecidos do repo (Cloudflare Pages CI)
const REQUIRED_CHECKS = ['Cloudflare Pages'];

export default {
  name: 'setup-create-github-branch-protection',
  description: 'Configura branch protection (master) e merge settings (só merge commit)',
  when: ['manual'],
  supports_dry_run: true,

  async run(ctx) {
    const { log, config, args } = ctx;
    const { dryRun } = args;
    const repo = config.repo ?? {};
    const owner = repo.owner ?? 'groufy';
    const name = repo.name ?? 'fimdatrilha.com.br';
    const branch = 'master';
    const steps = [];

    // 0. Verificar scope `repo`
    let scopes = [];
    try {
      const status = sh('gh auth status');
      const m = status.match(/Token scopes:\s*(.+)/i);
      if (m) scopes = m[1].split(',').map((s) => s.trim().replace(/['"]/g, ''));
    } catch {
      return { ok: false, message: 'gh não autenticado', fix_hint: 'gh auth login', steps };
    }
    if (!scopes.includes('repo')) {
      return {
        ok: false,
        message: 'Falta o scope `repo` para alterar configurações do repositório',
        fix_hint: 'gh auth refresh -s repo',
        details: [`scopes atuais: ${scopes.join(', ') || '?'}`],
        steps,
      };
    }

    // 1. Merge settings — só merge commit
    const mergePayload = {
      allow_squash_merge: false,
      allow_rebase_merge: false,
      allow_merge_commit: true,
    };

    if (dryRun) {
      steps.push(`[dry-run] PATCH repos/${owner}/${name}: allow_squash_merge=false, allow_rebase_merge=false, allow_merge_commit=true`);
    } else {
      sh(`gh api repos/${owner}/${name} --method PATCH \
        --field allow_squash_merge=false \
        --field allow_rebase_merge=false \
        --field allow_merge_commit=true`);
      steps.push('Merge settings: só merge commit habilitado (squash e rebase desabilitados)');
    }

    // 2. Branch protection em master
    const checksJson = JSON.stringify({
      strict: true,
      checks: REQUIRED_CHECKS.map((c) => ({ context: c })),
    });

    const protectionPayload = {
      required_status_checks: { strict: true, checks: REQUIRED_CHECKS.map((c) => ({ context: c })) },
      enforce_admins: true,
      required_pull_request_reviews: { required_approving_review_count: 0, dismiss_stale_reviews: false },
      restrictions: null,
      required_linear_history: false,
      allow_force_pushes: false,
      allow_deletions: false,
    };

    if (dryRun) {
      steps.push(`[dry-run] PUT branches/${branch}/protection: require PR + checks (${REQUIRED_CHECKS.join(', ')}) + bloquear push direto`);
      log.warn('[dry-run] nada gravado. Rode sem --dry-run para aplicar.');
      return {
        ok: true,
        dry_run: true,
        message: `Plano pronto para ${owner}/${name}@${branch}`,
        details: steps,
        steps,
      };
    }

    sh(`gh api repos/${owner}/${name}/branches/${branch}/protection --method PUT \
      --input - <<'EOF'
${JSON.stringify(protectionPayload, null, 2)}
EOF`);
    steps.push(`Branch protection em '${branch}': PR obrigatório + checks (${REQUIRED_CHECKS.join(', ')}) + push direto bloqueado`);

    return {
      ok: true,
      message: `Branch protection configurada em ${owner}/${name}@${branch}`,
      details: steps,
      steps,
    };
  },
};
