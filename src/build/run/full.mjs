import nodePath from 'node:path';
import { runPlugin } from '../../_engine/runner.mjs';
import { runFrameworkBuild } from '#lib/framework';

const GEO_STEPS = [
  ['build', 'make', 'llms'],
  ['build', 'make', 'robots'],
  ['build', 'make', 'api-json'],
  ['build', 'make', 'sitemap'],
];

function stepKey(d, a, s) { return `${d} ${a} ${s}`; }

export default {
  name: 'build-run-full',
  description: 'Pipeline completo: feriados → build → prerender → geo → indexnow',
  when: ['manual', 'ci'],
  supports_dry_run: true,
  depends: ['content check frontmatter'],

  async run(ctx) {
    const { log, paths, args } = ctx;
    const { dryRun } = args;
    const jsonMode = args.flags.json === true;
    const appDir = nodePath.join(paths.root, 'app');
    const steps = [];

    // 1. feriados
    if (dryRun) {
      log.warn('[dry-run] prismanage build make feriados');
      steps.push({ key: 'build make feriados', status: 'skipped' });
    } else {
      log.info('Passo 1/8: build make feriados');
      const r = await runPlugin('build', 'make', 'feriados', [], { jsonMode });
      steps.push({ key: 'build make feriados', status: r.status, message: r.results[0]?.message });
      if (r.status === 'error') return { ok: false, dry_run: false, message: 'Pipeline abortado em build make feriados', steps };
    }

    // 2. framework build
    if (dryRun) {
      log.warn('[dry-run] framework build');
      steps.push({ key: 'framework build', status: 'skipped' });
    } else {
      log.info('Passo 2/8: framework build');
      try {
        await runFrameworkBuild(appDir, { dryRun: false, log });
        steps.push({ key: 'framework build', status: 'ok' });
        log.success('Framework build concluído');
      } catch (err) {
        steps.push({ key: 'framework build', status: 'error', message: err.message });
        return { ok: false, dry_run: false, message: 'Pipeline abortado: framework build falhou', steps };
      }
    }

    // 3. prerender
    if (dryRun) {
      log.warn('[dry-run] prismanage build run prerender');
      steps.push({ key: 'build run prerender', status: 'skipped' });
    } else {
      log.info('Passo 3/8: build run prerender');
      const r = await runPlugin('build', 'run', 'prerender', [], { jsonMode });
      steps.push({ key: 'build run prerender', status: r.status, message: r.results[0]?.message });
      if (r.status === 'error') return { ok: false, dry_run: false, message: 'Pipeline abortado em build run prerender', steps };
    }

    // 4-7. geo
    for (let i = 0; i < GEO_STEPS.length; i++) {
      const [d, a, s] = GEO_STEPS[i];
      if (dryRun) {
        log.warn(`[dry-run] prismanage ${d} ${a} ${s}`);
        steps.push({ key: stepKey(d, a, s), status: 'skipped' });
      } else {
        log.info(`Passo ${4 + i}/8: ${d} ${a} ${s}`);
        const r = await runPlugin(d, a, s, [], { jsonMode });
        steps.push({ key: stepKey(d, a, s), status: r.status, message: r.results[0]?.message });
        if (r.status === 'error') return { ok: false, dry_run: false, message: `Pipeline abortado em ${stepKey(d, a, s)}`, steps };
      }
    }

    // 8. indexnow
    if (dryRun) {
      log.warn('[dry-run] prismanage build run indexnow');
      steps.push({ key: 'build run indexnow', status: 'skipped' });
    } else {
      log.info('Passo 8/8: build run indexnow');
      const r = await runPlugin('build', 'run', 'indexnow', [], { jsonMode });
      steps.push({ key: 'build run indexnow', status: r.status, message: r.results[0]?.message });
      if (r.status === 'error') return { ok: false, dry_run: false, message: 'Pipeline abortado em build run indexnow', steps };
    }

    const okCount = steps.filter(s => s.status === 'ok').length;
    return {
      ok: true,
      dry_run: dryRun,
      message: dryRun
        ? `[dry-run] ${steps.length} passos seriam executados`
        : `Pipeline completo: ${okCount}/${steps.length} passos concluídos`,
      steps,
    };
  },
};
