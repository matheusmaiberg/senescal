/**
 * lib/file-lock.mjs — Lock de arquivo síncrono via O_EXCL (portável Win/POSIX)
 *
 * Protege seções críticas read-modify-write sobre arquivos compartilhados
 * entre sessões/worktrees paralelas (sessions.json, registry.json,
 * falhas.md). Lock = arquivo irmão `<filePath>.lock`, criado com flag `wx`
 * (falha se já existir — atômico no nível do SO). Lock mais velho que
 * `staleMs` é considerado órfão (processo morto sem cleanup) e removido.
 */

import fs from 'node:fs';

// DEFAULT_TIMEOUT_MS DEVE ficar acima de DEFAULT_STALE_MS, com margem real.
// O loop só remove o lock como órfão quando `Date.now() - mtime > staleMs`, e só
// checa isso enquanto ainda não passou do `deadline` (agora + timeoutMs). Se
// timeoutMs <= staleMs, qualquer chamador que comece a esperar logo após um
// crash (0..staleMs de diferença) desiste por timeout ANTES do lock cruzar o
// limiar de staleness — exatamente o cenário que staleMs existe pra recuperar
// (review c1, issue #254: reproduzido com SIGKILL real nos defaults antigos
// 5000/10000, onde o 1º chamador subsequente ao crash sempre lançava timeout).
const DEFAULT_STALE_MS = 10000;
const DEFAULT_TIMEOUT_MS = 15000;
const DEFAULT_RETRY_DELAY_MS = 25;

/** Sleep síncrono via Atomics.wait — não busy-loop, não bloqueia em polling apertado. */
function sleepSync(ms) {
  const sab = new Int32Array(new SharedArrayBuffer(4));
  Atomics.wait(sab, 0, 0, ms);
}

/**
 * Executa `fn` sob lock exclusivo de `filePath` (lock file = `${filePath}.lock`).
 * Retry com backoff fixo até `timeoutMs`; lock com mtime mais velho que
 * `staleMs` é removido como órfão antes de tentar de novo. Lança se não
 * conseguir o lock dentro do timeout.
 *
 * @template T
 * @param {string} filePath
 * @param {() => T} fn — seção crítica SÍNCRONA (fn async não é suportado — o
 *   lock é liberado no `finally` antes de qualquer microtask pendente resolver)
 * @param {{ timeoutMs?: number, staleMs?: number, retryDelayMs?: number }} [opts]
 * @returns {T}
 */
export function withFileLock(filePath, fn, opts = {}) {
  const { timeoutMs = DEFAULT_TIMEOUT_MS, staleMs = DEFAULT_STALE_MS, retryDelayMs = DEFAULT_RETRY_DELAY_MS } = opts;
  const lockPath = `${filePath}.lock`;
  const deadline = Date.now() + timeoutMs;
  let fd;
  for (;;) {
    try {
      fd = fs.openSync(lockPath, 'wx');
      break;
    } catch (err) {
      if (err.code !== 'EEXIST') throw err;
      try {
        const st = fs.statSync(lockPath);
        if (Date.now() - st.mtimeMs > staleMs) {
          fs.rmSync(lockPath, { force: true });
          continue; // tenta de novo imediatamente, sem esperar retryDelayMs
        }
      } catch { /* lock sumiu entre o EEXIST e o stat — outra iteração resolve */ }
      if (Date.now() > deadline) {
        throw new Error(`withFileLock: timeout (${timeoutMs}ms) esperando lock de ${filePath}`);
      }
      sleepSync(retryDelayMs);
    }
  }
  try {
    return fn();
  } finally {
    try { fs.closeSync(fd); } catch { /* best-effort */ }
    try { fs.rmSync(lockPath, { force: true }); } catch { /* best-effort */ }
  }
}
