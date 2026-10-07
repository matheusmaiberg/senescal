/**
 * github/lib/git-push.mjs — `git push` com diagnóstico do remoto em destaque + retry transiente.
 *
 * Incidente 2026-10-07: o GitHub recusou pushes com
 * `! [remote rejected] <branch> (Internal Server Error)`. O `sync push` mostrava
 * só a dica genérica "verifique conectividade e permissões", escondendo o 500
 * real do remoto. Aqui:
 *   - a linha do remoto (`! [remote rejected] ...`, `remote: ...`, `RPC failed; HTTP 5xx`)
 *     é extraída e devolvida em destaque (mensagem e fix_hint);
 *   - falhas transitórias do servidor/rede são retentadas com backoff curto
 *     (push é idempotente); rejeições permanentes (non-fast-forward, branch
 *     protection, hook local) NUNCA são retentadas.
 *
 * Tudo injetável (`exec`, `sleep`, `cfg`) para teste sem rede.
 */

import { withRecovery, retryConfig, defaultSleep, transientHint } from './gh-write.mjs';

/** Rejeições do remoto que são falha de SERVIDOR (retentáveis). */
const REMOTE_TRANSIENT_RE = new RegExp([
  String.raw`remote rejected\].*\((?:Internal Server Error|Service Unavailable|Bad Gateway|Gateway Time-?out|internal error|failed to update ref|timeout)\)`,
  String.raw`RPC failed; HTTP 5\d\d`,
  String.raw`returned error: 5\d\d`,
  String.raw`HTTP/[\d.]+ 5\d\d`,
  'unexpected disconnect',
  'early EOF',
  'The remote end hung up unexpectedly',
  'Connection (?:reset|timed out)',
  'Could not resolve host',
  'Failed to connect',
  'Operation timed out',
].join('|'), 'i');

/** Rejeições PERMANENTES (têm precedência sobre as transitórias). */
const REMOTE_PERMANENT_RE = /non-fast-forward|fetch first|protected branch|hook declined|Permission denied|Authentication failed|denied to|\b403\b|GH006|GH013|pre-receive hook declined|stale info/i;

/**
 * Extrai do stderr do git as linhas que explicam a recusa do remoto.
 *
 * @param {string} stderr
 * @returns {string[]} linhas (trim), no máx. 4, na ordem em que aparecem
 */
export function extractRemoteLines(stderr) {
  const out = [];
  for (const raw of String(stderr ?? '').split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) continue;
    if (/^!\s*\[(?:remote )?rejected\]/i.test(line) ||
        /^remote:\s*\S/i.test(line) ||
        /RPC failed|returned error: \d{3}|unexpected disconnect|early EOF|hung up unexpectedly|Could not resolve host|Failed to connect/i.test(line)) {
      out.push(line);
    }
    if (out.length >= 4) break;
  }
  return out;
}

/**
 * @param {string} stderr
 * @returns {{ transient: boolean, remoteLines: string[], headline: string }}
 */
export function classifyPushFailure(stderr) {
  const text = String(stderr ?? '');
  const remoteLines = extractRemoteLines(text);
  const permanent = REMOTE_PERMANENT_RE.test(text);
  const transient = !permanent && REMOTE_TRANSIENT_RE.test(text);
  const headline = remoteLines[0] ?? (text.trim().split(/\r?\n/).filter(Boolean).slice(-1)[0] ?? 'erro desconhecido');
  return { transient, remoteLines, headline };
}

/**
 * Faz `git push -u origin <branch>` com retry transiente.
 * Nunca lança por falha de push — devolve resultado estruturado.
 *
 * @param {{ branch: string, cwd?: string, timeout?: number }} p
 * @param {{ exec: Function, sleep?: (ms:number)=>void, cfg?: {retries:number,baseMs:number}, notify?: (l:string)=>void }} deps
 * @returns {{ ok: true, attempts: number }
 *          | { ok: false, attempts: number, transient: boolean, remoteLines: string[], message: string, fixHint: string }}
 */
export function pushBranch({ branch, cwd, timeout }, deps) {
  const { exec, sleep = defaultSleep, cfg = retryConfig(), notify } = deps;
  let attempts = 0;
  let last = null;

  const run = (n) => {
    attempts = n;
    const r = exec('git', ['push', '-u', 'origin', branch], { cwd, timeout });
    if (!r.error && !r.signal && r.status === 0) return true;
    const text = r.error ? r.error.message : `${r.stderr ?? ''}\n${r.stdout ?? ''}`;
    const c = r.error || r.signal
      ? { transient: false, remoteLines: [], headline: r.error ? r.error.message : `terminado por sinal ${r.signal} (timeout?)` }
      : classifyPushFailure(text);
    last = { ...c, raw: text };
    const err = new Error(c.headline);
    err.transient = c.transient;
    throw err;
  };

  try {
    withRecovery({ run, cfg, sleep, label: `git push ${branch}`, notify });
    return { ok: true, attempts };
  } catch {
    const l = last ?? { transient: false, remoteLines: [], headline: 'erro desconhecido', raw: '' };
    const remote = l.remoteLines.length ? l.remoteLines.join(' | ') : l.headline;
    const tried = attempts > 1 ? ` (${attempts} tentativas)` : '';
    const message = l.remoteLines.length
      ? `Push falhou — o remoto respondeu: ${remote}${tried}`
      : `Push falhou: ${String(l.raw).trim().split(/\r?\n/).filter(Boolean).slice(-3).join(' | ') || l.headline}${tried}`;
    const fixHint = l.transient
      ? `${transientHint(cfg.retries)} Linha do remoto: ${remote}`
      : l.remoteLines.length
        ? `O remoto recusou o push (${remote}). Se for non-fast-forward: integre o remoto antes; se for branch protection/permissão: abra PR e confira permissões. Falhas de hook local pre-push aparecem acima.`
        : null;
    return { ok: false, attempts, transient: l.transient, remoteLines: l.remoteLines, message, fixHint };
  }
}
