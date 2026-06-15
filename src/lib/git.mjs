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
