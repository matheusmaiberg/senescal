/**
 * release/run/publish.mjs — Executa release estável (canal latest)
 *
 * Pipeline completo: testes → versão → changelog → commit/tag → publish latest → push → GitHub Release.
 * Em modo dry-run retorna o plano sem executar efeitos.
 *
 * Uso:
 *   senescal release run publish
 *   senescal release run publish --path packages/cli
 *   senescal release run publish --skip-tests
 *   senescal release run publish --dry-run
 *   senescal release run publish --version 1.2.0
 */

import path from 'node:path';
import { runReleasePipeline } from '../lib/pipeline.mjs';

export default {
  name: 'release-run-publish',
  description: 'Pipeline de release estável (canal latest) com testes, changelog, tag e publish',
  when: ['manual'],
  supports_dry_run: true,
  usage: [
    'senescal release run publish                            # detecta target, raiz do repo',
    'senescal release run publish --path packages/cli       # subpacote específico',
    'senescal release run publish --target npm              # target explícito',
    'senescal release run publish --version 1.2.0          # versão sobrescrita',
    'senescal release run publish --skip-tests             # pula testes (não recomendado)',
    'senescal release run publish --dry-run                # plano sem executar',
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
