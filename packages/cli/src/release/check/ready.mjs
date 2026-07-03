/**
 * release/check/ready.mjs — Verifica pré-condições para um release
 *
 * Agrega TODOS os problemas de uma vez (severidade 'error').
 * Não executa nenhum efeito colateral.
 *
 * Uso:
 *   prismanage release check ready
 *   prismanage release check ready --path packages/cli
 *   prismanage release check ready --target npm --channel pre
 */

import path from 'node:path';
import { validateReadiness } from '../lib/ready.mjs';
import { detectTarget, getTarget } from '../lib/registry.mjs';

export default {
  name: 'release-check-ready',
  description: 'Verifica pré-condições para release (git, tokens, manifesto, commits)',
  severity: 'error',
  when: ['manual'],
  supports_dry_run: false,
  usage: [
    'prismanage release check ready                              # detecta target automaticamente',
    'prismanage release check ready --path packages/cli         # subpacote específico',
    'prismanage release check ready --target npm --channel pre  # canal pre-release',
  ],

  async run(ctx) {
    const { log, paths, args } = ctx;
    const root = paths.root;

    // Resolve diretório do pacote (--path relativo à raiz)
    const relPath = args?.flags?.path ?? '.';
    const dir = path.resolve(root, relPath);

    // Resolve channel (padrão: stable)
    const channel = args?.flags?.channel ?? 'stable';
    if (channel !== 'stable' && channel !== 'pre') {
      return {
        ok: false,
        message: `canal inválido: "${channel}" — use 'stable' ou 'pre'`,
      };
    }

    // Resolve target
    let target;
    const targetSlug = args?.flags?.target;
    try {
      target = targetSlug ? getTarget(targetSlug) : detectTarget(dir);
    } catch (err) {
      return {
        ok: false,
        message: err.message,
        fix_hint: 'Use --target npm para forçar o target.',
      };
    }

    log.info(`Verificando prontidão para release [${target.name}] canal "${channel}"…`);

    const { ok, problems, facts } = validateReadiness({ root, dir, target, channel });

    if (!ok) {
      return {
        ok: false,
        message: `${problems.length} problema(s) impedem o release`,
        details: problems,
        fix_hint: 'Corrija todos os problemas listados antes de lançar.',
        next_command: `prismanage release check ready --path ${relPath} --channel ${channel}`,
      };
    }

    // Tudo ok — exibe facts e recomenda próximo passo
    const { branch, lastTag, commitCount, currentVersion, suggestedBump, suggestedVersion, suggestedPreVersion } = facts;

    const details = [
      `branch: ${branch}`,
      `última tag: ${lastTag ?? '(nenhuma)'}`,
      `commits releasáveis: ${commitCount}`,
      `versão atual: ${currentVersion}`,
      `bump sugerido: ${suggestedBump ?? 'nenhum'}`,
      `próxima versão (stable): ${suggestedVersion ?? 'n/a'}`,
      `próxima versão (pre): ${suggestedPreVersion ?? 'n/a'}`,
    ];

    const nextPath = relPath !== '.' ? ` --path ${relPath}` : '';
    const nextCommand = channel === 'pre'
      ? `prismanage release run pre${nextPath}`
      : `prismanage release run pre${nextPath}`;

    return {
      ok: true,
      message: `Pronto para release ${channel} — v${channel === 'pre' ? suggestedPreVersion : suggestedVersion}`,
      details,
      next_command: nextCommand,
      facts,
    };
  },
};
