/**
 * release/run/publish.mjs — Executa release estável (canal latest)
 *
 * Pipeline completo: testes → versão → changelog → commit/tag → publish latest → push → GitHub Release.
 * Em modo dry-run retorna o plano sem executar efeitos.
 *
 * Uso:
 *   prismanage release run publish
 *   prismanage release run publish --path packages/cli
 *   prismanage release run publish --skip-tests
 *   prismanage release run publish --dry-run
 *   prismanage release run publish --version 1.2.0
 */

import path from 'node:path';
import { runReleasePipeline } from '../lib/pipeline.mjs';

export default {
  name: 'release-run-publish',
  description: 'Pipeline de release estável (canal latest) com testes, changelog, tag e publish',
  when: ['manual'],
  supports_dry_run: true,
  usage: [
    'prismanage release run publish                            # detecta target, raiz do repo',
    'prismanage release run publish --path packages/cli       # subpacote específico',
    'prismanage release run publish --target npm              # target explícito',
    'prismanage release run publish --version 1.2.0          # versão sobrescrita',
    'prismanage release run publish --skip-tests             # pula testes (não recomendado)',
    'prismanage release run publish --dry-run                # plano sem executar',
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
      channel: 'stable',
      dir,
      targetSlug,
      versionOverride,
      skipTests,
    });
  },
};
