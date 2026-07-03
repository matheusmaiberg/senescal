/**
 * release/run/pre.mjs — Executa release em canal pre-release (rc/next)
 *
 * Pipeline completo: testes → versão → changelog → commit/tag → publish next → push → GitHub Release.
 * Em modo dry-run retorna o plano sem executar efeitos.
 *
 * Uso:
 *   prismanage release run pre
 *   prismanage release run pre --path packages/cli
 *   prismanage release run pre --skip-tests
 *   prismanage release run pre --dry-run
 *   prismanage release run pre --version 1.2.0-rc.5
 */

import path from 'node:path';
import { runReleasePipeline } from '../lib/pipeline.mjs';

export default {
  name: 'release-run-pre',
  description: 'Pipeline de pre-release (canal next/rc) com testes, changelog, tag e publish',
  when: ['manual'],
  supports_dry_run: true,
  usage: [
    'prismanage release run pre                            # detecta target, raiz do repo',
    'prismanage release run pre --path packages/cli       # subpacote específico',
    'prismanage release run pre --target npm              # target explícito',
    'prismanage release run pre --version 1.0.0-rc.3     # versão sobrescrita',
    'prismanage release run pre --skip-tests              # pula testes (não recomendado)',
    'prismanage release run pre --dry-run                 # plano sem executar',
  ],

  async run(ctx) {
    const { paths, args } = ctx;
    const root = paths.root;

    const relPath = args?.flags?.path ?? '.';
    const dir = path.resolve(root, relPath);
    const targetSlug = args?.flags?.target;
    const versionOverride = args?.flags?.version;
    const skipTests = !!(args?.flags?.['skip-tests']);

    return runReleasePipeline(ctx, {
      channel: 'pre',
      dir,
      targetSlug,
      versionOverride,
      skipTests,
    });
  },
};
