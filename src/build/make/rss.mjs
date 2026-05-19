import { execSync } from 'node:child_process';
import nodePath from 'node:path';

export default {
  name: 'build-make-rss',
  description: 'Gera dist/feed.xml',
  when: ['post-build', 'manual'],

  async run(ctx) {
    const { log, paths, args } = ctx;
    const script = nodePath.join(paths.root, 'app', 'scripts', 'rss-feed.cjs');

    if (args.dryRun) {
      log.info(`[dry-run] node ${script}`);
      return { ok: true, result: 'created', message: '[dry-run] RSS não gerado', dry_run: true };
    }

    execSync(`node "${script}"`, { cwd: paths.root, stdio: 'inherit' });

    return {
      ok: true,
      result: 'created',
      message: 'Feed RSS gerado em dist/feed.xml',
    };
  },
};
