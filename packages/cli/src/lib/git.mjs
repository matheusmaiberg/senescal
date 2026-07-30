/**
 * lib/git.mjs — Helpers de git compartilhados entre dominios do `prismanage`.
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
import nodePath from 'node:path';

const GIT_DEFAULTS = { autoSync: true, remote: 'origin' };
const DEFAULT_TIMEOUT_MS = 30_000;

/** Le o bloco `git` de manage.config.json com defaults seguros. */
export function gitConfig(ctx) {
  return { ...GIT_DEFAULTS, ...(ctx?.config?.git ?? {}) };
}

function cleanOutput(str) {
  // Normaliza CRLF -> LF e remove APENAS quebras de linha no final.
  // Preserva espacos no inicio (essencial para git status --porcelain).
  return (str ?? '').replace(/\r\n/g, '\n').replace(/[\r\n]+$/, '');
}

function trimOutput(str) {
  return (str ?? '').replace(/\r\n/g, '\n').trim();
}

/**
 * Roda `git <args>` via spawnSync (sem shell — sem problema de quoting no
 * Windows). Por padrao lanca em falha; com allowFail devolve o status.
 * Fonte unica do wrapper de git do projeto.
 * @returns {{ ok: boolean, stdout: string, stderr: string, status: number }}
 */
export function git(args, { cwd, allowFail = false, timeout = DEFAULT_TIMEOUT_MS } = {}) {
  const res = spawnSync('git', args, {
    cwd,
    encoding: 'utf-8',
    timeout,
    env: { ...process.env, LC_ALL: 'C', LANG: 'C', LANGUAGE: 'C' },
  });

  if (res.error) {
    if (allowFail) {
      return { ok: false, stdout: '', stderr: res.error.message, status: 1 };
    }
    throw new Error(`git ${args.join(' ')} falhou: ${res.error.message}`);
  }

  if (res.signal) {
    const msg = `git ${args.join(' ')} terminado por sinal ${res.signal} (timeout ${timeout}ms?)`;
    if (allowFail) {
      return { ok: false, stdout: cleanOutput(res.stdout), stderr: msg, status: 1 };
    }
    throw new Error(msg);
  }

  const stdout = cleanOutput(res.stdout ?? '');
  const stderr = trimOutput(res.stderr ?? '');

  if (res.status !== 0 && !allowFail) {
    throw new Error(`git ${args.join(' ')} falhou: ${stderr || stdout.trim() || 'erro desconhecido'}`);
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
 * Parser deterministico de `git status --porcelain=1`.
 * Convensao das colunas do porcelain v1 (campo de status XY de 2 chars,
 * depois ' ' + caminho):
 *   - `??`                 -> arquivo nao-rastreado (untracked)
 *   - 1a coluna (X) != ' ' -> mudanca staged (index)
 *   - 2a coluna (Y) != ' ' -> mudanca nao-staged (working tree)
 *
 * @param {string} cwd  diretorio do repo
 * @param {object} [opts]
 * @param {boolean} [opts.ignoreEol]  quando true, mudancas SO-DE-EOL (CRLF vs LF)
 *   em arquivos RASTREADOS nao contam como sujo — usa `git diff --ignore-cr-at-eol
 *   --quiet` para decidir se ha conteudo real. Untracked SEMPRE conta (conteudo novo).
 * @returns {{ dirty: boolean, count: number, staged: number, modified: number, untracked: number }}
 */
export function isDirty(cwd, { ignoreEol = false } = {}) {
  const raw = git(['status', '--porcelain'], { cwd, allowFail: true }).stdout;
  const lines = raw === '' ? [] : raw.split('\n');
  let staged = 0, modified = 0, untracked = 0;
  for (const l of lines) {
    if (l.length < 2) continue;
    const x = l[0], y = l[1];
    if (x === '?' && y === '?') { untracked++; continue; }
    if (x !== ' ') staged++;
    if (y !== ' ') modified++;
  }
  const counts = { count: lines.length, staged, modified, untracked };
  if (!ignoreEol) {
    return { dirty: lines.length > 0, ...counts };
  }
  // EOL-tolerante: untracked e conteudo novo (sempre conta). Mudancas em arquivos
  // rastreados so contam se houver diff ALEM de CR-at-EOL (CRLF vs LF). Falha-fechado:
  // erro no diff (ok:false) => trata como conteudo real => dirty (nao arrisca clobber).
  if (untracked > 0) return { dirty: true, ...counts };
  if (staged === 0 && modified === 0) return { dirty: false, ...counts };
  const unstagedReal = !git(['diff', '--ignore-cr-at-eol', '--quiet'], { cwd, allowFail: true }).ok;
  const stagedReal   = !git(['diff', '--cached', '--ignore-cr-at-eol', '--quiet'], { cwd, allowFail: true }).ok;
  return { dirty: unstagedReal || stagedReal, ...counts };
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

/**
 * Detecta a raiz do repositorio git a partir de um diretorio.
 * @param {string} [cwd]
 * @returns {string|null}
 */
export function findRepoRoot(cwd) {
  const res = git(['rev-parse', '--show-toplevel'], { cwd, allowFail: true });
  return res.ok ? res.stdout : null;
}

// ─── worktrees ──────────────────────────────────────────────────────────────
// Compartilhado entre os dominios `agent` (worktrees por agente) e `github`
// (deteccao de colisao: branch de issue ja com checkout numa worktree) —
// fonte unica do parsing de `git worktree list --porcelain`.

/**
 * Parseia `git worktree list --porcelain` em [{ path, head, branch?, detached?, bare? }].
 * Inclui a worktree PRINCIPAL (1a entrada). Nunca lanca — repo ausente/sem
 * worktrees devolve [].
 * @param {string} cwd — diretorio do repo
 * @returns {Array<{ path: string, head?: string, branch?: string, detached?: boolean, bare?: boolean }>}
 */
export function listWorktrees(cwd) {
  const out = git(['worktree', 'list', '--porcelain'], { cwd, allowFail: true }).stdout;
  const result = [];
  for (const block of out.split(/\n\n+/)) {
    const wt = {};
    for (const line of block.split('\n')) {
      if (line.startsWith('worktree ')) wt.path = line.slice(9);
      else if (line.startsWith('HEAD ')) wt.head = line.slice(5);
      else if (line.startsWith('branch ')) wt.branch = line.slice(7).replace(/^refs\/heads\//, '');
      else if (line === 'detached') wt.detached = true;
      else if (line === 'bare') wt.bare = true;
    }
    if (wt.path) result.push(wt);
  }
  return result;
}

/**
 * True se `branch` esta com checkout em alguma worktree do repo em `cwd`
 * (opcionalmente exceto `exceptPath`).
 * @param {string} cwd
 * @param {string} branch
 * @param {string|null} [exceptPath]
 * @returns {boolean}
 */
export function isBranchCheckedOut(cwd, branch, exceptPath = null) {
  return listWorktrees(cwd).some(
    (w) => w.branch === branch && (!exceptPath || nodePath.resolve(w.path) !== nodePath.resolve(exceptPath)),
  );
}

/**
 * Encontra a worktree (se houver) que tem `branch` com checkout no repo em `cwd`.
 * Usado para evitar colisao (git recusa a mesma branch em 2 worktrees) antes de
 * tentar um `git checkout`/`checkout -b` — ex.: `github sync start` quando a
 * branch da issue ja foi aberta via `agent sync start`.
 * @param {string} cwd
 * @param {string|null|undefined} branch
 * @returns {{ path: string, branch: string } | null}
 */
export function findWorktreeForBranch(cwd, branch) {
  if (!branch) return null;
  const wt = listWorktrees(cwd).find((w) => w.branch === branch);
  return wt ? { path: wt.path, branch: wt.branch } : null;
}

/**
 * True se `cwd` esta numa worktree SECUNDARIA (nao e o working dir principal).
 * A primeira entrada de `git worktree list --porcelain` e sempre a principal.
 * Usado para desativar operacoes que tocam a working tree quando estamos numa
 * worktree isolada (ex.: sync local de master apos merge).
 * @param {string} cwd
 * @returns {boolean}
 */
export function isWorktree(cwd) {
  const wts = listWorktrees(cwd);
  if (wts.length === 0) return false;
  const current = nodePath.resolve(cwd);
  const mainPath = nodePath.resolve(wts[0].path);
  return current !== mainPath;
}

/**
 * Detacha `cwd` no topo de `ref` (branch de integracao), opcionalmente
 * avancando o ref local antes via `remoteRef`. Sequencia segura: detach no
 * commit atual PRIMEIRO (libera `ref` de estar checked-out neste worktree —
 * só assim `git branch -f` funciona sem "used by worktree"), depois avanca
 * `ref` se `remoteRef` foi passado — só quando for fast-forward real (`ref`
 * ancestral de `remoteRef`; ver review c1 do PR #265) — depois detach final
 * no novo topo.
 *
 * `branch -f` é reset incondicional do ponteiro do ref: sem a checagem de
 * ancestralidade, avançar `master` local para `origin/master` descartaria
 * silenciosamente um commit LOCAL nunca pushado (ex.: `agent sync merge`
 * avança `refs/heads/master` via `update-ref`, puramente local, sem push —
 * ver `agent/lib/worktree.mjs`). O `git merge --ff-only` que este código
 * substituiu falhava nesse caso (seguro); preservamos essa mesma garantia
 * aqui em vez de trocá-la por overwrite silencioso.
 *
 * Dono UNICO da danca "devolver o dir principal ao modelo master-fixo" —
 * reusada por `agent sync detach` (detach manual, sem avancar) e
 * `github sync done` (pos-merge: avanca + detach). Nunca lanca; falha vira
 * `{ ok:false }` com o stderr do passo que falhou.
 *
 * @param {string} cwd
 * @param {string} ref — branch de integracao (ex.: 'master')
 * @param {{ remoteRef?: string }} [opts] — se dado, `git branch -f ref remoteRef` antes do detach final (só se for fast-forward)
 * @returns {{ ok: boolean, sha?: string, stderr?: string }}
 */
export function detachAtRef(cwd, ref, { remoteRef } = {}) {
  const step1 = git(['checkout', '--detach', 'HEAD'], { cwd, allowFail: true });
  if (!step1.ok) return { ok: false, stderr: step1.stderr };

  if (remoteRef) {
    // Fast-forward safety: só avança se `remoteRef` for descendente de `ref`.
    // `merge-base --is-ancestor` sai != 0 tanto se `ref` está à frente quanto
    // se divergiu — nos dois casos recusamos (fail-closed, nunca sobrescreve
    // história local sem aviso).
    const ffCheck = git(['merge-base', '--is-ancestor', ref, remoteRef], { cwd, allowFail: true });
    if (!ffCheck.ok) {
      return { ok: false, stderr: `${ref} não é fast-forward para ${remoteRef} (divergiu ou está à frente) — recuso sobrescrever` };
    }
    const step2 = git(['branch', '-f', ref, remoteRef], { cwd, allowFail: true });
    if (!step2.ok) return { ok: false, stderr: step2.stderr };
  }

  const step3 = git(['checkout', '--detach', ref], { cwd, allowFail: true });
  if (!step3.ok) return { ok: false, stderr: step3.stderr };

  const sha = git(['rev-parse', 'HEAD'], { cwd, allowFail: true });
  return { ok: true, sha: sha.ok ? sha.stdout : undefined };
}
