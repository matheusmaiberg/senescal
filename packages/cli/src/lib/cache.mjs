/**
 * lib/cache.mjs — Cache in-process leve para o prismanage.
 *
 * Suporta funções síncronas e assíncronas, com TTL configurável.
 * Passar `--refresh` em qualquer comando do prismanage desativa o cache
 * para aquela invocação.
 */

const REFRESH_MODE = process.argv.includes('--refresh');

/** @type {Map<string, { value: any, expiresAt: number }>} */
const cache = new Map();

function makeKey(fnName, args, keyFn) {
  return `${fnName}::${keyFn ? keyFn(...args) : JSON.stringify(args)}`;
}

/**
 * Memoiza uma função síncrona.
 * @template {(...args: any[]) => any} T
 * @param {T} fn
 * @param {{ ttlMs?: number, keyFn?: (...args: Parameters<T>) => string }} [opts]
 * @returns {T}
 */
export function memoizeSync(fn, opts = {}) {
  const { ttlMs = 60000, keyFn } = opts;

  return function memoized(...args) {
    if (REFRESH_MODE) return fn.apply(this, args);

    const key = makeKey(fn.name, args, keyFn);
    const now = Date.now();
    const hit = cache.get(key);
    if (hit && hit.expiresAt > now) {
      return hit.value;
    }

    const value = fn.apply(this, args);
    cache.set(key, { value, expiresAt: now + ttlMs });
    return value;
  };
}

/**
 * Memoiza uma função assíncrona.
 * A Promise em voo é reutilizada para evitar chamadas duplicadas concorrentes.
 * @template {(...args: any[]) => Promise<any>} T
 * @param {T} fn
 * @param {{ ttlMs?: number, keyFn?: (...args: Parameters<T>) => string }} [opts]
 * @returns {T}
 */
export function memoizeAsync(fn, opts = {}) {
  const { ttlMs = 60000, keyFn } = opts;

  return async function memoized(...args) {
    if (REFRESH_MODE) return fn.apply(this, args);

    const key = makeKey(fn.name, args, keyFn);
    const now = Date.now();
    const hit = cache.get(key);
    if (hit && hit.expiresAt > now) {
      return hit.value;
    }

    const promise = fn.apply(this, args);
    cache.set(key, { value: promise, expiresAt: now + ttlMs });

    try {
      const result = await promise;
      // Substitui a Promise pelo resultado resolvido no cache.
      cache.set(key, { value: result, expiresAt: now + ttlMs });
      return result;
    } catch (err) {
      // Em caso de erro, remove do cache para permitir retry.
      cache.delete(key);
      throw err;
    }
  };
}

/**
 * Limpa todo o cache in-process.
 */
export function clearCache() {
  cache.clear();
}
