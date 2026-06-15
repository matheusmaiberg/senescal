/**
 * setup/run/pocketbase — Aplica o schema do PocketBase (migrations).
 *
 * Comando: prismanage setup run pocketbase [--dry-run]
 *
 * REUSA o runner existente em /migrations (não reimplementa migrations).
 * Requer PB_URL + credencial de superuser (PB_SUPERUSER_EMAIL/PASSWORD ou
 * PB_SUPERUSER_TOKEN) no ambiente — o runner lê de .env.local na raiz.
 * --dry-run repassa --dry-run pro runner (lista pendências, não altera).
 */

import { execSync } from 'node:child_process';

export default {
  name: 'setup-run-pocketbase',
  description: 'Aplica o schema do PocketBase via runner de /migrations',
  when: ['manual'],
  supports_dry_run: true,

  async run(ctx) {
    const { log, paths, args } = ctx;
    const { dryRun } = args;

    // Pré-requisito: credencial de superuser (o runner também valida, mas avisamos cedo)
    const hasCreds =
      !!(process.env.PB_SUPERUSER_TOKEN || process.env.PB_ADMIN_TOKEN) ||
      !!(process.env.PB_SUPERUSER_EMAIL && process.env.PB_SUPERUSER_PASSWORD);
    if (!hasCreds) {
      return {
        ok: false,
        message: 'Sem credencial de superuser do PocketBase',
        fix_hint: 'defina PB_SUPERUSER_EMAIL/PASSWORD (ou PB_SUPERUSER_TOKEN) em .env.local na raiz',
        details: ['o runner de /migrations precisa autenticar como superuser'],
        steps: [],
      };
    }

    const cmd = `npx tsx migrations/_runner.ts${dryRun ? ' --dry-run' : ''}`;
    log.info(`> ${cmd}`);

    let out = '';
    try {
      out = execSync(cmd, { cwd: paths.root, encoding: 'utf-8', stdio: ['pipe', 'pipe', 'pipe'], timeout: 120000 });
    } catch (err) {
      return {
        ok: false,
        message: 'Runner de migrations falhou',
        fix_hint: 'rode `npx tsx migrations/_runner.ts` na raiz pra ver o erro completo',
        details: [(err.stdout || '') + (err.stderr || err.message || '')].filter(Boolean).slice(0, 1),
        steps: [],
      };
    }

    return {
      ok: true,
      dry_run: dryRun,
      message: dryRun ? 'Migrations (dry-run) listadas' : 'Schema do PocketBase aplicado',
      details: out.trim().split('\n').slice(-12),
      steps: [cmd],
    };
  },
};
