/**
 * lib/git.mjs — Helpers de git compartilhados entre domínios do `prismanage`.
 *
 * Regra de ouro da sincronizacao automatica (multi-agente):
 *   AUTO-FETCH sim, AUTO-PULL/CHECKOUT no working dir principal JAMAIS.
 *
 * `git fetch` so mexe no object store e em refs/remotes/* — NUNCA na working
 * tree — entao e seguro mesmo com a arvore suja e compartilhada entre worktrees
 * (um unico .git). Tudo que mexe na arvore (pull/checkout/merge no root) precisa
 * de guarda de "branch em checkout" + arvore limpa, e fica fora deste modulo.
 */

import { spawnSync } from 'node:child_process';

const GIT_DEFAULTS = { autoSync: true, remote: 'origin' };

/** Le o bloco `git` de manage.config.json com defaults seguros. */
export function gitConfig(ctx) {
  return { ...GIT_DEFAULTS, ...(ctx?.config?.git ?? {}) };
}

/**
 * Roda `git <args>` via spawnSync (sem shell — sem problema de quoting no
 * Windows). Por padrao lanca em falha; com allowFail devolve o status.
 * Fonte unica do wrapper de git do projeto.
 * @returns {{ ok: boolean, stdout: string, stderr: string, status: number }}
 */
export function git(args, { cwd, allowFail = false } = {}) {
  const res = spawnSync('git', args, { cwd, encoding: 'utf-8' });
  const stdout = (res.stdout ?? '').replace(/\r\n/g, '\n').trim();
  const stderr = (res.stderr ?? '').replace(/\r\n/g, '\n').trim();
  if (res.status !== 0 && !allowFail) {
    throw new Error(`git ${args.join(' ')} falhou: ${stderr || stdout || 'erro desconhecido'}`);
  }
  return { ok: res.status === 0, stdout, stderr, status: res.status ?? 1 };
}

/**
 * Garante que o remote-tracking de `ref` esta fresco via `git fetch` (read-only;
 * NUNCA toca a working tree). Degrada silencioso se offline ou autoSync desligado.
 *
 * @param {object} ctx               contexto do plugin (usa ctx.config + ctx.paths.root)
 * @param {string} ref               ex.: 'master'
 * @param {object} [opts]
 * @param {string} [opts.cwd]        diretorio do repo (default ctx.paths.root)
 * @param {boolean} [opts.force]     ignora a flag autoSync (ex.: --fetch explicito)
 * @returns {{ fetched: boolean, ahead: number, behind: number,
 *            remote: string, remoteRef: string, error?: string }}
 *   behind = quantos commits o ref LOCAL esta atras de <remote>/<ref>.
 */
export function ensureFresh(ctx, ref, { cwd, force = false } = {}) {
  const cfg = gitConfig(ctx);
  const root = cwd ?? ctx?.paths?.root;
  const out = { fetched: false, ahead: 0, behind: 0, remote: cfg.remote, remoteRef: `${cfg.remote}/${ref}` };

  if (!force && !cfg.autoSync) return out;

  const fetched = git(['fetch', cfg.remote, ref], { cwd: root, allowFail: true });
  out.fetched = fetched.ok;
  if (!fetched.ok) {
    out.error = fetched.stderr || 'git fetch falhou (offline?)';
    return out;
  }

  const rl = git(['rev-list', '--left-right', '--count', `${cfg.remote}/${ref}...${ref}`], {
    cwd: root,
    allowFail: true,
  });
  if (rl.ok) {
    const [behind, ahead] = rl.stdout.split(/\s+/).map((n) => Number(n) || 0);
    out.behind = behind;
    out.ahead = ahead;
  }
  return out;
}

/**
 * Sujeira local da working tree em `cwd`, via `git status --porcelain`.
 * Pure-local e rapido (sem rede). Convencao das colunas do porcelain v1
 * (campo de status XY de 2 chars, depois ' ' + caminho):
 *   - `??`                 -> arquivo nao-rastreado (untracked)
 *   - 1a coluna (X) != ' ' -> mudanca staged (index)
 *   - 2a coluna (Y) != ' ' -> mudanca nao-staged (working tree)
 *
 * Cuidado: o wrapper `git()` faz .trim() na saida, o que remove o espaco
 * inicial da PRIMEIRA linha quando ela e do tipo " M arquivo" (so working
 * tree). Por isso reconstruimos o campo XY com tolerancia a esse trim.
 *
 * @param {string} cwd  diretorio do repo
 * @returns {{ dirty: boolean, count: number, staged: number, modified: number, untracked: number }}
 */
export function isDirty(cwd) {
  const lines = git(['status', '--porcelain'], { cwd, allowFail: true }).stdout
    .split('\n')
    .filter(Boolean);
  let staged = 0, modified = 0, untracked = 0;
  for (const l of lines) {
    // XY canonico: se o char no indice 2 e o separador (' '), XY = l[0..1];
    // senao o .trim() comeu o espaco inicial -> XY real = ' ' + l[0].
    const xy = l[2] === ' ' ? l.slice(0, 2) : ' ' + l[0];
    const x = xy[0], y = xy[1];
    if (x === '?' && y === '?') { untracked++; continue; }
    if (x !== ' ') staged++;
    if (y !== ' ') modified++;
  }
  return { dirty: lines.length > 0, count: lines.length, staged, modified, untracked };
}

/**
 * Quantos commits o HEAD local esta ATRAS de `<remote>/<ref>`.
 *
 * Com `fetch:false` (default) e 100% offline/side-effect-free: le apenas o
 * remote-tracking ref ja existente via `git rev-list --count HEAD..<remote>/<ref>`
 * (allowFail -> 0 se o ref for desconhecido). Com `fetch:true` faz `git fetch
 * <remote> <ref>` antes (rede; so mexe no object store + refs/remotes/*).
 *
 * @param {string} ref               ex.: 'master'
 * @param {object} [opts]
 * @param {string} [opts.cwd]        diretorio do repo
 * @param {string} [opts.remote]     default 'origin'
 * @param {boolean} [opts.fetch]     default false (sem rede)
 * @returns {number} commits atras (0 se desconhecido / offline)
 */
export function behindCount(ref, { cwd, remote = 'origin', fetch = false } = {}) {
  if (fetch) {
    git(['fetch', remote, ref], { cwd, allowFail: true });
  }
  const res = git(['rev-list', '--count', `HEAD..${remote}/${ref}`], { cwd, allowFail: true });
  return res.ok ? (Number(res.stdout) || 0) : 0;
}

/**
 * Resolve a base "fresca" para criar uma worktree/branch: `<remote>/<ref>` quando
 * o fetch deu certo; senao o `<ref>` local (fallback offline). Loga a decisao.
 * Criar uma branch a partir do remote-tracking nao toca working tree nenhuma.
 *
 * @returns {string} ex.: 'origin/master' ou 'master'
 */
export function freshBaseRef(ctx, ref, { cwd, force = false, log } = {}) {
  const fresh = ensureFresh(ctx, ref, { cwd, force });
  if (fresh.fetched) {
    log?.info?.(
      `git: base atualizada -> ${fresh.remoteRef}` +
        (fresh.behind ? ` (${ref} local estava ${fresh.behind} commit(s) atras)` : ''),
    );
    return fresh.remoteRef;
  }
  log?.warn?.(`git: fetch indisponivel (${fresh.error ?? 'autoSync off'}) — usando ${ref} local`);
  return ref;
}
