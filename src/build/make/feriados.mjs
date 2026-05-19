import { execSync } from 'node:child_process';
import nodePath from 'node:path';

export default {
  name: 'build-make-feriados',
  description: 'Baixa dados de feriados nacionais',
  when: ['manual'],

  async run(ctx) {
    const { log, paths, args } = ctx;
    const script = nodePath.join(paths.root, 'app', 'scripts', 'build', 'fetch-feriados.mjs');

    if (args.dryRun) {
      log.info(`[dry-run] node ${script}`);
      return { ok: true, result: 'fetched', message: '[dry-run] Feriados não baixados', dry_run: true };
    }

    execSync(`node "${script}"`, { cwd: paths.root, stdio: 'inherit' });

    return {
      ok: true,
      result: 'fetched',
      message: 'Feriados atualizados (nacional, estadual, Paranaguá)',
    };
  },
};
