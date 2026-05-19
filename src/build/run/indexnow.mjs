import { execSync } from 'node:child_process';
import nodePath from 'node:path';

const SCRIPT = 'node scripts/indexnow-submit.cjs';

export default {
  name: 'build-run-indexnow',
  description: 'Submete URLs ao IndexNow para indexação rápida',
  when: ['manual', 'post-deploy'],
  supports_dry_run: true,

  async run(ctx) {
    const { log, paths, args } = ctx;
    const { dryRun } = args;
    const cwd = nodePath.join(paths.root, 'app');

    if (dryRun) {
      log.warn(`[dry-run] ${SCRIPT}`);
      return {
        ok: true,
        dry_run: true,
        message: '[dry-run] IndexNow não executado',
        steps: [{ script: 'indexnow-submit', ok: true, skipped: true }],
      };
    }

    try {
      log.info(`Executando: ${SCRIPT}`);
      execSync(SCRIPT, { cwd, stdio: 'inherit' });
      log.success('IndexNow concluído');
    } catch (err) {
      log.error(`Falha: ${err.message}`);
      return {
        ok: false,
        dry_run: false,
        message: `IndexNow falhou: ${err.message}`,
        fix_hint: 'Verifique conectividade e chaves em app/scripts/indexnow-submit.cjs',
        steps: [{ script: 'indexnow-submit', ok: false, error: err.message }],
      };
    }

    return {
      ok: true,
      dry_run: false,
      message: 'URLs submetidas ao IndexNow com sucesso',
      steps: [{ script: 'indexnow-submit', ok: true }],
    };
  },
};
