import nodePath from 'node:path';
import { runPlugin } from '../../_engine/runner.mjs';
import { runFrameworkBuild } from '#lib/framework';

const PLUGIN_STEPS = [
  // sitemap saiu: o canônico é app/scripts/generate-sitemap.cjs (rodado no prerender).
  ['build', 'run',  'prerender'],
  ['build', 'make', 'rss'],
  ['build', 'make', 'api-json'],
  ['build', 'make', 'robots'],
  ['build', 'make', 'llms'],
  ['build', 'run',  'indexnow'],
];

function stepKey(d, a, s) { return `${d} ${a} ${s}`; }

export default {
  name: 'build-run-cloudflare',
  description: 'Pipeline Cloudflare: build → sitemap + rss + geo → indexnow',
  when: ['manual', 'ci'],
  supports_dry_run: true,

  async run(ctx) {
    const { log, paths, args } = ctx;
    const { dryRun } = args;
    const jsonMode = args.flags.json === true;
    const appDir = nodePath.join(paths.root, 'app');
    const total = 1 + PLUGIN_STEPS.length;
    const steps = [];

    // 1. framework build
    if (dryRun) {
      log.warn('[dry-run] framework build');
      steps.push({ key: 'framework build', status: 'skipped' });
    } else {
      log.info(`Passo 1/${total}: framework build`);
      try {
        await runFrameworkBuild(appDir, { dryRun: false, log });
        steps.push({ key: 'framework build', status: 'ok' });
        log.success('Framework build concluído');
      } catch (err) {
        steps.push({ key: 'framework build', status: 'error', message: err.message });
        return { ok: false, dry_run: false, message: 'Pipeline abortado: framework build falhou', steps };
      }
    }

    // 2-7. plugins
    for (let i = 0; i < PLUGIN_STEPS.length; i++) {
      const [d, a, s] = PLUGIN_STEPS[i];
      if (dryRun) {
        log.warn(`[dry-run] prismanage ${d} ${a} ${s}`);
        steps.push({ key: stepKey(d, a, s), status: 'skipped' });
      } else {
        log.info(`Passo ${2 + i}/${total}: ${d} ${a} ${s}`);
        const r = await runPlugin(d, a, s, [], { jsonMode });
        steps.push({ key: stepKey(d, a, s), status: r.status, message: r.results[0]?.message });
        if (r.status === 'error') return { ok: false, dry_run: false, message: `Pipeline abortado em ${stepKey(d, a, s)}`, steps };
      }
    }

    const okCount = steps.filter(s => s.status === 'ok').length;
    return {
      ok: true,
      dry_run: dryRun,
      message: dryRun
        ? `[dry-run] ${steps.length} passos seriam executados`
        : `Pipeline Cloudflare concluído: ${okCount}/${steps.length} passos`,
      steps,
    };
  },
};
