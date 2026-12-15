/**
 * github/lib/pr-create.mjs — `gh pr create` com retry transiente e SEM duplicar PR.
 *
 * Se o GitHub recusar a escrita (5xx / corpo vazio), tenta de novo com backoff
 * curto; antes de cada nova tentativa (e ao desistir) lista os PRs abertos da
 * mesma head: se o PR já nasceu, devolve a URL dele em vez de criar outro.
 */

import { sh as defaultSh, isTransientError } from './sh.mjs';
import { withRecovery, retryConfig, toExpectedError } from './gh-write.mjs';

/**
 * @param {{ prArgs: string[], branch: string, cwd: string, timeout?: number }} p
 *   prArgs — argumentos após `gh` (`['pr','create',...]`)
 * @param {{ sh?: Function, sleep?: (ms:number)=>void, cfg?: {retries:number,baseMs:number}, notify?: (l:string)=>void }} [deps]
 * @returns {string} URL do PR (criado agora ou já existente)
 * @throws {import('./gh-write.mjs').GhApiError}
 */
/** Base do PR a partir de prArgs (`--base <b>` ou `--base=<b>`), ou null. */
export function prBaseFromArgs(prArgs) {
  for (let i = 0; i < prArgs.length; i++) {
    if (prArgs[i] === '--base') return String(prArgs[i + 1] ?? '') || null;
    if (String(prArgs[i]).startsWith('--base=')) return String(prArgs[i]).slice('--base='.length) || null;
  }
  return null;
}

export function createPullRequest({ prArgs, branch, cwd, timeout = 30_000 }, deps = {}) {
  const { sh = defaultSh, sleep, cfg = retryConfig(), notify } = deps;
  const base = prBaseFromArgs(prArgs);

  const run = () => sh('gh', prArgs, { cwd, timeout, maxAttempts: 1 });

  const verify = () => {
    // Filtra pela base (servidor via --base + conferência de baseRefName quando
    // presente): um PR aberto da mesma head para OUTRA base não é este recurso.
    const listArgs = ['pr', 'list', '--head', branch, '--state', 'open', '--json', 'url,baseRefName', '--limit', '10'];
    if (base) listArgs.push('--base', base);
    const raw = sh('gh', listArgs, { cwd, timeout: 20_000, maxAttempts: 1 });
    const list = JSON.parse(raw);
    const hit = Array.isArray(list)
      ? list.find((p) => p?.url && (!base || !p.baseRefName || p.baseRefName === base))
      : null;
    return hit ? { value: String(hit.url) } : null;
  };

  try {
    return withRecovery({ run, verify, isTransient: isTransientError, cfg, sleep, notify, label: 'gh pr create' });
  } catch (err) {
    throw toExpectedError('gh pr create', err, cfg, (m) => isTransientError({ message: m }));
  }
}
