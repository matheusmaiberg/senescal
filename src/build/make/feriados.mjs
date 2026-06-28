import { existsSync } from 'node:fs';
import nodePath from 'node:path';
import { run } from '../../lib/run.mjs';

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

    // O fetcher nunca foi implementado (app/scripts/build/fetch-feriados.mjs ausente).
    // Pula sem derrubar o pipeline (build run full) em vez de crashar.
    if (!existsSync(script)) {
      log.warn(`Fetcher de feriados ausente (${script}) — passo pulado.`);
      return { ok: true, result: 'skipped', message: 'Feriados pulado (fetch-feriados.mjs não implementado)' };
    }

    const res = run('node', [script], { cwd: paths.root, stdio: 'inherit' });
    if (!res.ok) {
      return {
        ok: false,
        result: 'failed',
        message: 'Falha ao baixar feriados',
        details: [res.stderr || res.stdout || 'erro desconhecido'],
      };
    }

    return {
      ok: true,
      result: 'fetched',
      message: 'Feriados atualizados (nacional, estadual, Paranaguá)',
    };
  },
};
