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
export function createPullRequest({ prArgs, branch, cwd, timeout = 30_000 }, deps = {}) {
  const { sh = defaultSh, sleep, cfg = retryConfig(), notify } = deps;

  const run = () => sh('gh', prArgs, { cwd, timeout, maxAttempts: 1 });

  const verify = () => {
    const raw = sh('gh', ['pr', 'list', '--head', branch, '--state', 'open', '--json', 'url', '--limit', '1'], { cwd, timeout: 20_000, maxAttempts: 1 });
    const list = JSON.parse(raw);
    return Array.isArray(list) && list[0]?.url ? { value: String(list[0].url) } : null;
  };

  try {
    return withRecovery({ run, verify, isTransient: isTransientError, cfg, sleep, notify, label: 'gh pr create' });
  } catch (err) {
    throw toExpectedError('gh pr create', err, cfg, (m) => isTransientError({ message: m }));
  }
}
