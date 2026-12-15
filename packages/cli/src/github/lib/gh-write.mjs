/**
 * github/lib/gh-write.mjs — Escritas no GitHub que NUNCA mascaram o erro real.
 *
 * Problema (incidente 2026-10-07): o GitHub recusou escritas durante ~10 min
 * devolvendo HTTP 5xx com corpo VAZIO e Content-Type JSON. O `gh` (Go) tenta
 * decodificar o corpo de erro (`parseErrorResponse` em pkg/cmd/api/api.go) e
 * morre com o texto opaco `unexpected end of JSON input` — sem status, sem
 * endpoint. O senescal repassava isso como "Erro não mapeado" e nem tentava
 * de novo (a mensagem não casava com o classificador de transientes).
 *
 * Este módulo é o ponto único (DRY) das escritas `gh api -X POST|PATCH|PUT|DELETE`:
 *   - roda `gh api ... --include` para obter o STATUS HTTP real (os cabeçalhos
 *     saem em stdout antes do `gh` tentar decodificar o corpo);
 *   - classifica a falha (transiente × permanente) e monta erro CLARO
 *     (método, endpoint, status, trecho do corpo/stderr, fix_hint);
 *   - retry com backoff curto SÓ para transientes (5xx, corpo vazio, rede,
 *     rate limit) — 4xx nunca é retentado;
 *   - antes de repetir um POST que cria recurso, VERIFICA se o recurso já
 *     nasceu (comentário de issue, PR) para não duplicar.
 *
 * LIMITAÇÃO (anti-duplicação): um POST em falha AMBÍGUA (5xx de corpo vazio,
 * erro de rede/timeout — sem garantia de que o servidor não criou o recurso)
 * SEM verificador registrado para o endpoint NÃO é retentado: repetir às
 * cegas poderia duplicar. PATCH/PUT/DELETE seguem retentáveis (idempotentes).
 * Para tornar um novo endpoint POST retentável, registre um verificador em
 * VERIFIERS abaixo.
 *
 * Tudo é injetável (`exec`, `sleep`, `cfg`) — zero rede nos testes.
 *
 * Config (env): SENESCAL_GH_RETRIES (retentativas após a 1ª; default 3, 0 desliga)
 *               SENESCAL_GH_BACKOFF_MS (base do backoff; default 1000 → 1s/2s/4s, teto 10000)
 *               Nomes legados PRISMANAGE_GH_RETRIES / PRISMANAGE_GH_BACKOFF_MS
 *               seguem aceitos como fallback (o nome SENESCAL_* vence).
 */

import { readFileSync } from 'node:fs';
import { isAbsolute, resolve } from 'node:path';

// ─── config ───────────────────────────────────────────────────────────────────

export const DEFAULT_RETRIES = 3;
export const DEFAULT_BACKOFF_MS = 1000;
/** Retry-After maior que isto não é esperado: falha rápido com a dica. */
export const MAX_RETRY_AFTER_MS = 10_000;

/**
 * @param {NodeJS.ProcessEnv} [env]
 * @returns {{ retries: number, baseMs: number }}
 */
/** Teto do backoff base (SENESCAL_GH_BACKOFF_MS acima disto é clampado). */
export const MAX_BACKOFF_MS = 10_000;

export function retryConfig(env = process.env) {
  const r = Number.parseInt(env.SENESCAL_GH_RETRIES ?? env.PRISMANAGE_GH_RETRIES ?? '', 10);
  const b = Number.parseInt(env.SENESCAL_GH_BACKOFF_MS ?? env.PRISMANAGE_GH_BACKOFF_MS ?? '', 10);
  return {
    retries: Number.isFinite(r) && r >= 0 ? Math.min(r, 10) : DEFAULT_RETRIES,
    baseMs: Number.isFinite(b) && b >= 0 ? Math.min(b, MAX_BACKOFF_MS) : DEFAULT_BACKOFF_MS,
  };
}

// ─── classificação de texto (compartilhada com sh.isTransientError) ──────────

/**
 * Padrões de falha transiente em texto livre (stderr do gh/git, mensagem de Error).
 * 4xx e falhas lógicas NÃO entram aqui.
 */
export const TRANSIENT_TEXT_RE = new RegExp([
  'HTTP 5\\d\\d',
  "invalid character '<'",
  "Unexpected token '<'",
  // gh (Go) decodificando corpo de erro VAZIO (5xx sem corpo) — o caso do incidente.
  'unexpected end of JSON input',
  'Internal Server Error',
  'Bad Gateway',
  'Service Unavailable',
  'Gateway Time-?out',
  'ECONNRESET', 'ETIMEDOUT', 'ENOTFOUND', 'EAI_AGAIN', 'ECONNREFUSED', 'ENETUNREACH',
  'socket hang up', 'getaddrinfo', 'temporary failure',
].join('|'), 'i');

// ─── parsing de `gh api --include` ───────────────────────────────────────────

/**
 * Separa o bloco de cabeçalhos HTTP (impresso por `--include`) do corpo.
 *
 * @param {string} stdout
 * @returns {{ status: number, statusText: string, headers: Record<string,string>, body: string } | null}
 *   null quando stdout não começa com uma linha de status HTTP.
 */
export function parseIncluded(stdout) {
  const text = String(stdout ?? '');
  const m = text.match(/^HTTP\/[\d.]+ (\d{3})[ \t]*([^\r\n]*)\r?\n/);
  if (!m) return null;
  const rest = text.slice(m[0].length);
  const sep = rest.match(/\r?\n\r?\n/);
  const headBlock = sep ? rest.slice(0, sep.index) : rest;
  const body = sep ? rest.slice(sep.index + sep[0].length) : '';
  const headers = {};
  for (const line of headBlock.split(/\r?\n/)) {
    const i = line.indexOf(':');
    if (i > 0) headers[line.slice(0, i).trim().toLowerCase()] = line.slice(i + 1).trim();
  }
  return { status: Number(m[1]), statusText: m[2].trim(), headers, body: body.trim() };
}

/** Retry-After (segundos) → ms. null se ausente/inválido (datas HTTP ignoradas). */
export function retryAfterMs(headers) {
  const v = Number.parseInt(headers?.['retry-after'] ?? '', 10);
  return Number.isFinite(v) && v >= 0 ? v * 1000 : null;
}

// ─── detecção de escrita `gh api` ────────────────────────────────────────────

const WRITE_METHODS = new Set(['POST', 'PATCH', 'PUT', 'DELETE']);
const BODY_FLAGS = new Set(['-f', '-F', '--field', '--raw-field', '--input']);
const VALUE_FLAGS = new Set(['-H', '--header', '--jq', '-q', '-t', '--template', '--hostname', '--cache', '-p', '--preview']);

/**
 * Reconhece `gh api <endpoint> ...` de ESCRITA. Método explícito (-X/--method)
 * vence; sem ele o gh assume POST quando há -f/-F/--input (mas nunca em GET
 * explícito, que usa -f como query string). `graphql` fica de fora (query ou
 * mutation têm tratamento próprio em transport/graphql.mjs).
 *
 * @param {string[]} args — argumentos após `gh`
 * @returns {{ method: string, endpoint: string } | null}
 */
export function detectGhApiWrite(args) {
  if (!Array.isArray(args) || args[0] !== 'api') return null;
  let method = null;
  let endpoint = null;
  let hasBody = false;
  for (let i = 1; i < args.length; i++) {
    const a = String(args[i]);
    if (a === '-X' || a === '--method') { method = String(args[++i] ?? '').toUpperCase(); continue; }
    if (a.startsWith('--method=')) { method = a.slice(9).toUpperCase(); continue; }
    if (BODY_FLAGS.has(a)) { hasBody = true; i++; continue; }
    if (a.startsWith('-')) {
      if (VALUE_FLAGS.has(a)) i++;
      continue;
    }
    if (endpoint === null) endpoint = a;
  }
  if (!endpoint || endpoint === 'graphql') return null;
  const effective = method ?? (hasBody ? 'POST' : 'GET');
  if (!WRITE_METHODS.has(effective)) return null;
  return { method: effective, endpoint: endpoint.replace(/^\/+/, '') };
}

/**
 * Extrai o payload enviado (campos -f/-F e/ou JSON de --input) como objeto —
 * usado pelos verificadores de idempotência.
 *
 * @param {string[]} args
 * @param {string} [stdinInput]
 * @param {string} [cwd] — `--input <relativo>` é resolvido contra este diretório
 * @returns {Record<string, any>}
 */
export function extractPayload(args, stdinInput, cwd) {
  const out = {};
  for (let i = 1; i < args.length; i++) {
    const a = args[i];
    if (['-f', '-F', '--field', '--raw-field'].includes(a)) {
      const kv = String(args[++i] ?? '');
      const eq = kv.indexOf('=');
      if (eq > 0) out[kv.slice(0, eq)] = kv.slice(eq + 1);
    } else if (a === '--input') {
      const src = args[++i];
      try {
        const path = src === '-' || !cwd || isAbsolute(src) ? src : resolve(cwd, src);
        const raw = src === '-' ? stdinInput : readFileSync(path, 'utf-8');
        Object.assign(out, JSON.parse(raw ?? '{}'));
      } catch { /* payload ilegível: o verificador simplesmente não acha nada */ }
    }
  }
  return out;
}

// ─── erro estruturado ────────────────────────────────────────────────────────

/**
 * Erro de escrita no GitHub. `expected`/`fixHint` são lidos pelo runner para
 * exibir "✗ mensagem + Dica" em vez de "Erro não mapeado no plugin".
 */
export class GhApiError extends Error {
  /**
   * @param {string} message
   * @param {{ method?: string, endpoint?: string, status?: number|null, transient?: boolean,
   *           attempts?: number, fixHint?: string, retryAfterMs?: number|null }} meta
   */
  constructor(message, meta = {}) {
    super(message);
    this.name = 'GhApiError';
    this.expected = true;
    Object.assign(this, meta);
  }
}

const snippet = (s, n = 240) => {
  const t = String(s ?? '').replace(/\s+/g, ' ').trim();
  return t.length > n ? `${t.slice(0, n)}…` : t;
};

export const STATUS_PAGE = 'https://www.githubstatus.com';

/** fix_hint acionável para falha transitória (compartilhado com git-push). */
export function transientHint(retries) {
  return 'O GitHub devolveu 5xx/resposta vazia (falha transitória do servidor, não do senescal). ' +
    `Tente de novo em alguns minutos e confira ${STATUS_PAGE} (nem sempre reflete degradação só de escrita). ` +
    `Mais tentativas automáticas: SENESCAL_GH_RETRIES=<n> (atual: ${retries}; legado PRISMANAGE_GH_* aceito).`;
}

function hintFor({ status, transient, rateLimited, retryAfterSec, retryAfterMs, rateLimitReset, noVerifierAmbiguous, retries }) {
  const resetInfo = rateLimitReset != null && Number.isFinite(Number(rateLimitReset))
    ? ` O limite reseta em ${new Date(Number(rateLimitReset) * 1000).toISOString()} (x-ratelimit-reset: ${rateLimitReset}).`
    : '';
  if (noVerifierAmbiguous) {
    return 'Falha ambígua num POST sem verificador de idempotência: não retentei automaticamente para não duplicar o recurso. ' +
      'Confira no GitHub se ele já foi criado; se não foi, rode de novo manualmente.';
  }
  if (rateLimited && retryAfterMs != null && retryAfterMs > MAX_RETRY_AFTER_MS) {
    return `Rate limit do GitHub: Retry-After de ${retryAfterSec}s acima do teto automático de ${MAX_RETRY_AFTER_MS / 1000}s — não vou retentar agora; aguarde e rode de novo.${resetInfo}`;
  }
  if (rateLimited && retryAfterSec != null) {
    return `Rate limit do GitHub: espere ${retryAfterSec}s (Retry-After) e rode de novo.${resetInfo}`;
  }
  if (rateLimited) {
    return `Rate limit do GitHub (sem Retry-After): falha transitória — retentando com backoff.${resetInfo}`;
  }
  if (transient) return transientHint(retries);
  if (status === 401) return 'Credencial inválida/expirada: rode `gh auth status` / `gh auth login`.';
  if (status === 403) return 'Sem permissão (escopo do token, SSO ou branch protection): confira `gh auth status` e as permissões no repositório.';
  if (status === 404) return 'Recurso inexistente ou token sem acesso ao repositório: confira owner/repo/número e `gh auth status`.';
  if (status === 422) return 'GitHub rejeitou o payload (validação). Leia o corpo da resposta acima e corrija o dado enviado — repetir não ajuda.';
  return 'Veja o status HTTP e o corpo da resposta acima; erros 4xx não são retentados automaticamente.';
}

/**
 * Classifica o resultado de UMA execução de `gh api ... --include`.
 *
 * @param {{ status: number|null, error?: any, signal?: string|null, stdout: string, stderr: string }} raw
 * @param {string} method
 * @returns {{ ok: true, status: number, body: string, headers: object }
 *          | { ok: false, transient: boolean, status: number|null, reason: string,
 *              bodySnippet: string, stderrSnippet: string, retryAfterMs: number|null, rateLimited: boolean,
 *              rateLimitReset: string|null, ambiguous: boolean, timeoutLike: boolean }}
 */
export function classifyAttempt(raw, method) {
  const stderr = String(raw.stderr ?? '');
  if (raw.error || raw.signal) {
    const msg = raw.error ? raw.error.message : `terminado por sinal ${raw.signal} (timeout?)`;
    // Timeout (signal) e erro de spawn não retentam o POST — multiplicariam a
    // espera e poderiam duplicar. Com verificador, withRecovery roda o verify
    // UMA vez antes de desistir (timeoutLike); sem ele, falha na hora.
    return { ok: false, transient: false, status: null, reason: msg, bodySnippet: '', stderrSnippet: snippet(stderr), retryAfterMs: null, rateLimited: false, rateLimitReset: null, ambiguous: true, timeoutLike: true };
  }

  const parsed = parseIncluded(raw.stdout);
  const status = parsed?.status ?? null;
  const body = parsed ? parsed.body : String(raw.stdout ?? '').trim();
  const headers = parsed?.headers ?? {};

  if (raw.status === 0) {
    if (status === null) return { ok: true, status: 200, body, headers };
    // 2xx sem corpo em POST/PATCH (exceto 202/204): o caller faria JSON.parse('')
    // → "Unexpected end of JSON input". Trata como falha ambígua (o verificador,
    // se houver, descobre se o recurso nasceu).
    const expectsBody = (method === 'POST' || method === 'PATCH') && status !== 202 && status !== 204;
    if (expectsBody && body === '') {
      return { ok: false, transient: true, status, reason: `HTTP ${status} sem corpo (esperava JSON)`, bodySnippet: '', stderrSnippet: snippet(stderr), retryAfterMs: null, rateLimited: false, rateLimitReset: null, ambiguous: true, timeoutLike: false };
    }
    return { ok: true, status, body, headers };
  }

  // ── falha ──
  const reasonParts = [];
  if (status !== null) reasonParts.push(`HTTP ${status}${parsed?.statusText ? ` ${parsed.statusText.replace(/^\d{3}\s*/, '')}` : ''}`);
  if (status !== null && status >= 400 && body === '') reasonParts.push('resposta vazia do GitHub (sem corpo de erro)');
  if (status === null) reasonParts.push(snippet(stderr) || `gh saiu com status ${raw.status}`);

  const ra = retryAfterMs(headers);
  const rateLimitReset = headers['x-ratelimit-reset'] ?? null;
  // 429 é sempre rate-limit (transiente); 403 só quando é secondary rate limit
  // (texto secondary/abuse) ou vem com Retry-After.
  const rateLimited = status === 429 ||
    (status === 403 && (ra !== null || /secondary rate limit|abuse/i.test(`${body} ${stderr}`)));

  let transient;
  if (rateLimited) {
    // Sem Retry-After → backoff padrão; com RA ≤ teto → dorme min(RA, teto);
    // RA acima do teto → não retenta agora (hint traz o reset quando disponível).
    transient = ra === null || ra <= MAX_RETRY_AFTER_MS;
  } else if (status !== null) {
    transient = status >= 500;
  } else {
    // Sem resposta HTTP: erro de rede/decodificação — só texto reconhecido é transiente.
    transient = TRANSIENT_TEXT_RE.test(stderr);
  }

  return {
    ok: false, transient, status,
    reason: reasonParts.join(' — '),
    bodySnippet: snippet(body), stderrSnippet: snippet(stderr),
    retryAfterMs: ra, rateLimited, rateLimitReset,
    // Ambígua = o servidor PODE ter criado o recurso antes de falhar (corpo
    // vazio/sem resposta). POST sem verificador não retenta nesse caso.
    ambiguous: !rateLimited && (body === '' || status === null),
    timeoutLike: false,
  };
}

// ─── núcleo genérico: retry + verificação de idempotência ────────────────────

export const defaultSleep = (ms) => {
  if (ms <= 0) return;
  try { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms); } catch { /* sem Atomics: retry imediato */ }
};

/**
 * Loop de retry com backoff para escritas, com verificação de idempotência.
 *
 * - `run(n)` executa a tentativa n (1-based): retorna o valor ou LANÇA.
 * - Só retenta se o erro for transiente (`err.transient` quando definido,
 *   senão `isTransient(err)`).
 * - Antes de cada retentativa — e uma última vez ao desistir de uma falha
 *   transiente — chama `verify()`: se devolver `{ value }`, o recurso JÁ foi
 *   criado pela tentativa "falha": retorna esse valor (nada de duplicata).
 * - Timeout/sinal NÃO é retentado: com `verify` registrado, erro timeout-like
 *   sai do loop direto para a verificação final ÚNICA (a escrita pode ter
 *   completado no servidor) — vale mesmo quando o texto também é classificado
 *   como transiente (ex.: `sh(gh): spawnSync gh ETIMEDOUT` nos helpers).
 * - Erro com `retryAfterMs` dorme `min(retryAfterMs, MAX_RETRY_AFTER_MS)`.
 *
 * @template T
 * @param {{ run: (attempt: number) => T,
 *           verify?: (() => ({ value: T } | null | undefined)) | null,
 *           isTransient?: (err: any) => boolean,
 *           cfg?: { retries: number, baseMs: number },
 *           sleep?: (ms: number) => void,
 *           label?: string,
 *           notify?: (line: string) => void }} p
 * @returns {T}
 */
export function withRecovery({ run, verify, isTransient, cfg = retryConfig(), sleep = defaultSleep, label = 'gh', notify = (l) => process.stderr.write(l) }) {
  const total = cfg.retries + 1;
  const transientOf = (err) => (typeof err?.transient === 'boolean' ? err.transient : (isTransient ? isTransient(err) : false));
  // Timeout-like: flag explícita vence (GhApiError de resposta HTTP traz
  // timeoutLike:false — um 504 "Gateway Timeout" continua retentável). Sem
  // flag, só shapes de spawn/sinal/timeout do processo, NÃO texto HTTP
  // genérico ("Gateway Timeout" não casa: exige timed␣out, timeout␣<n> ou "(timeout").
  const timeoutLike = (err) => {
    if (err?.timeoutLike === true) return true;
    if (err?.timeoutLike === false) return false;
    if (err?.signal != null) return true;
    return /terminado por sinal|ETIMEDOUT|spawnSync|timed\s+out|timeout\s+\d|\(timeout/i.test(String(err?.message ?? ''));
  };
  const safeVerify = () => { try { return verify ? verify() : null; } catch { return null; } };

  let lastErr;
  let sawTransient = false;
  for (let n = 1; n <= total; n++) {
    if (n > 1) {
      const found = safeVerify();
      if (found) return found.value;
    }
    try {
      return run(n);
    } catch (err) {
      lastErr = err;
      // Timeout-like ANTES de qualquer retry (independente de transientOf):
      // sai direto p/ o verify final único abaixo, sem 2º POST. Só com verify
      // registrado — chamadores sem verify (git-push) mantêm o retry deles.
      if (verify && timeoutLike(err)) break;
      if (!transientOf(err)) break;
      sawTransient = true;
      if (n === total) break;
      let wait = cfg.baseMs * 2 ** (n - 1);
      if (typeof err?.retryAfterMs === 'number') wait = Math.min(err.retryAfterMs, MAX_RETRY_AFTER_MS);
      const full = String(err?.message ?? '');
      // Em erros de CLI (`sh(gh ...) saiu com status N\nstderr: ...`) o útil é o stderr, não a linha de comando.
      const first = (full.includes('\nstderr: ') ? full.split('\nstderr: ')[1] : full).split('\n')[0].slice(0, 120);
      notify(`[gh] falha transitória em ${label} (${first}); retry ${n + 1}/${total} em ${Math.round(wait / 100) / 10}s…\n`);
      sleep(wait);
    }
  }
  if (sawTransient || (verify && timeoutLike(lastErr))) {
    const found = safeVerify();
    if (found) return found.value;
  }
  throw lastErr;
}

// ─── verificadores de idempotência (registry) ────────────────────────────────

const norm = (s) => String(s ?? '').replace(/\r\n/g, '\n').trim();

/**
 * Cada verificador: `match(endpoint)` → grupos; `find(groups, payload, ctx)` →
 * `{ value }` (JSON string, como o POST devolveria) ou null. `ctx.gh(args)`
 * roda `gh` de leitura e devolve stdout (lança em falha).
 * Para suportar outro endpoint basta registrar aqui (open/closed).
 */
export const VERIFIERS = [
  {
    name: 'issue-comment',
    method: 'POST',
    match: (ep) => ep.match(/^repos\/([^/]+)\/([^/]+)\/issues\/(\d+)\/comments$/),
    find([, owner, repo, num], payload, ctx) {
      if (!payload.body) return null;
      const since = new Date(ctx.startedAt - 120_000).toISOString();
      const raw = ctx.gh(['api', `repos/${owner}/${repo}/issues/${num}/comments`, '-X', 'GET', '-f', 'per_page=100', '-f', `since=${since}`]);
      const list = JSON.parse(raw);
      const hit = Array.isArray(list) ? list.find((c) => norm(c.body) === norm(payload.body)) : null;
      return hit ? { value: JSON.stringify(hit) } : null;
    },
  },
  {
    name: 'pull-request',
    method: 'POST',
    match: (ep) => ep.match(/^repos\/([^/]+)\/([^/]+)\/pulls$/),
    find([, owner, repo], payload, ctx) {
      if (!payload.head) return null;
      const head = String(payload.head).includes(':') ? payload.head : `${owner}:${payload.head}`;
      const getArgs = ['api', `repos/${owner}/${repo}/pulls`, '-X', 'GET', '-f', `head=${head}`, '-f', 'state=open', '-f', 'per_page=5'];
      if (payload.base) getArgs.push('-f', `base=${payload.base}`);
      const raw = ctx.gh(getArgs);
      const list = JSON.parse(raw);
      const hit = Array.isArray(list)
        ? list.find((p) => !payload.base || p.base?.ref === payload.base) ?? null
        : null;
      return hit ? { value: JSON.stringify(hit) } : null;
    },
  },
];

/** @returns {{ verifier: typeof VERIFIERS[number], groups: RegExpMatchArray } | null} */
export function findVerifier(method, endpoint) {
  for (const v of VERIFIERS) {
    if (v.method !== method) continue;
    const groups = v.match(endpoint);
    if (groups) return { verifier: v, groups };
  }
  return null;
}

// ─── execução de `gh api` de escrita ─────────────────────────────────────────

/**
 * Executa uma escrita `gh api` com diagnóstico claro, retry transiente e
 * verificação de idempotência. Retorna o CORPO da resposta (igual ao `gh api`
 * sem --include) ou lança {@link GhApiError}.
 *
 * @param {string[]} args — argumentos após `gh` (começam com 'api')
 * @param {{ cwd?: string, timeout?: number, input?: string, env?: NodeJS.ProcessEnv }} opts
 * @param {{ exec: (program: string, args: string[], opts: object) => { status: number|null, stdout: string, stderr: string, error?: any, signal?: string|null },
 *           sleep?: (ms: number) => void, cfg?: { retries: number, baseMs: number },
 *           notify?: (l: string) => void, now?: () => number }} deps
 * @returns {string}
 */
export function runGhApiWrite(args, opts, deps) {
  const w = detectGhApiWrite(args);
  if (!w) throw new Error('runGhApiWrite: args não são uma escrita gh api');
  const { method, endpoint } = w;
  const { exec, sleep = defaultSleep, cfg = retryConfig(), notify, now = Date.now } = deps;
  const startedAt = now();
  const label = `${method} ${endpoint}`;

  const callerWantsHeaders = args.includes('--include') || args.includes('-i');
  const fullArgs = callerWantsHeaders ? args : [...args, '--include'];

  const found = findVerifier(method, endpoint);
  const verify = found
    ? () => found.verifier.find(
      found.groups,
      extractPayload(args, opts.input, opts.cwd),
      {
        startedAt,
        gh: (a) => {
          const r = exec('gh', a, { cwd: opts.cwd, timeout: 20_000, env: opts.env });
          if (r.error || r.status !== 0) throw new Error('verify read failed');
          return String(r.stdout ?? '').trim();
        },
      },
    )
    : null;

  const run = (attempt) => {
    const raw = exec('gh', fullArgs, opts);
    const c = classifyAttempt(raw, method);
    if (c.ok) return callerWantsHeaders ? String(raw.stdout ?? '').trim() : c.body;

    // DELETE repetido após falha ambígua: 404 = já foi removido → sucesso.
    if (method === 'DELETE' && attempt > 1 && c.status === 404) return '';

    const lines = [`gh api ${label} falhou: ${c.reason}`];
    if (c.bodySnippet) lines.push(`corpo: ${c.bodySnippet}`);
    if (c.stderrSnippet && c.stderrSnippet !== c.reason) lines.push(`stderr: ${c.stderrSnippet}`);
    const retryAfterSec = c.retryAfterMs != null ? Math.ceil(c.retryAfterMs / 1000) : null;
    // POST ambíguo SEM verificador: não retenta (poderia duplicar o recurso).
    const noVerifierAmbiguous = method === 'POST' && !found && c.ambiguous === true && !c.rateLimited;
    throw new GhApiError(lines.join('\n'), {
      method, endpoint, status: c.status, transient: c.transient && !noVerifierAmbiguous, attempts: attempt,
      retryAfterMs: c.retryAfterMs, timeoutLike: c.timeoutLike === true, ambiguous: c.ambiguous === true,
      rateLimitReset: c.rateLimitReset ?? null,
      fixHint: hintFor({ status: c.status, transient: c.transient, rateLimited: c.rateLimited, retryAfterSec, retryAfterMs: c.retryAfterMs, rateLimitReset: c.rateLimitReset, noVerifierAmbiguous, retries: cfg.retries }),
    });
  };

  try {
    return withRecovery({ run, verify, cfg, sleep, label, notify });
  } catch (err) {
    if (err instanceof GhApiError && err.attempts > 1) err.message += `\ntentativas: ${err.attempts}`;
    throw err;
  }
}

// ─── erro esperado a partir de falha de CLI (gh pr create, gh issue create…) ─

/**
 * Converte o Error do `sh()` (formato `sh(gh ...) saiu com status N\nstderr: ...`)
 * em {@link GhApiError} legível: sem a linha de comando gigante (título/corpo),
 * com o stderr do gh em destaque e fix_hint acionável.
 *
 * @param {string} label — ex.: 'gh pr create'
 * @param {Error} err
 * @param {{ retries: number }} [cfg]
 * @param {(m: string) => boolean} [isTransientText]
 * @returns {GhApiError}
 */
export function toExpectedError(label, err, cfg = retryConfig(), isTransientText = (m) => TRANSIENT_TEXT_RE.test(m)) {
  if (err instanceof GhApiError) return err;
  const msg = String(err?.message ?? err);
  const i = msg.indexOf('\nstderr: ');
  const detail = snippet(i >= 0 ? msg.slice(i + 9) : msg, 400);
  const transient = isTransientText(msg);
  return new GhApiError(`${label} falhou: ${detail || 'sem detalhe do gh'}`, {
    transient,
    fixHint: transient
      ? transientHint(cfg.retries)
      : 'Leia a mensagem do gh acima (4xx/validação não são retentados). Confira `gh auth status` e as permissões.',
  });
}
