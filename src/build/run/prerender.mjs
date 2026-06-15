import { execSync } from 'node:child_process';
import nodePath from 'node:path';

// Defere ao build CANÔNICO do app (cwd=app/): usa os scripts que existem em
// app/scripts/ e leem o domínio do config (generate-sitemap.cjs). RSS saiu
// daqui — virou o plugin `build make rss` (self-contained, domínio do config).
const SCRIPTS = [
  { label: 'prerender', cmd: 'node scripts/prerender.mjs' },
  { label: 'sitemap',   cmd: 'node scripts/generate-sitemap.cjs' },
];

export default {
  name: 'build-run-prerender',
  description: 'Executa prerender SSG + regenera sitemap e RSS',
  when: ['manual', 'post-build'],
  supports_dry_run: true,

  async run(ctx) {
    const { log, paths, args } = ctx;
    const { dryRun } = args;
    const cwd = nodePath.join(paths.root, 'app');
    const steps = [];

    for (const { label, cmd } of SCRIPTS) {
      if (dryRun) {
        log.warn(`[dry-run] ${cmd}`);
        steps.push({ script: label, ok: true, skipped: true });
        continue;
      }

      try {
        log.info(`Executando: ${cmd}`);
        execSync(cmd, { cwd, stdio: 'inherit' });
        steps.push({ script: label, ok: true });
        log.success(`${label} concluído`);
      } catch (err) {
        log.error(`Falha em ${label}: ${err.message}`);
        steps.push({ script: label, ok: false, error: err.message });
        return {
          ok: false,
          dry_run: dryRun,
          message: `Prerender interrompido em '${label}'`,
          fix_hint: 'Verifique se dist/ existe antes do prerender (rode prismanage build run full primeiro)',
          steps,
        };
      }
    }

    return {
      ok: true,
      dry_run: dryRun,
      message: dryRun
        ? `[dry-run] ${SCRIPTS.length} scripts seriam executados`
        : `Prerender concluído: ${SCRIPTS.length} scripts executados`,
      steps,
    };
  },
};
