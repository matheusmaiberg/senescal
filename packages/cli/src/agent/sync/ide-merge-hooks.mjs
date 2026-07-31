/**
 * agent/sync/ide-merge-hooks.mjs — Fonte ÚNICA de verdade para detach/reattach
 * da worktree IDE antes/depois do merge da branch de integração (#308).
 *
 * PORQUÊ um módulo separado (e não apenas hooks git): o `sync done` usa
 * `gh pr merge`, que é uma chamada à API GraphQL/REST do GitHub — NÃO executa
 * `git merge` local. Hooks `pre-merge-commit`/`post-merge` são disparados
 * EXCLUSIVAMENTE pelo binário `git` durante um `git merge` local (githooks(5)).
 * Portanto, o fluxo automatizado precisa chamar estas funções EXPLICITAMENTE;
 * os hooks standalone (hooks/pre-merge-ide.mjs, hooks/post-merge-ide.mjs)
 * continuam úteis APENAS como feature complementar para usuários que fazem
 * `git merge` local manual.
 *
 * `done.mjs` importa e chama:
 *   - `preMergeDetach(repoRoot, integ)` ANTES do `gh pr merge`
 *   - `postMergeReattach(repoRoot, integ)` DEPOIS do `detachAtRef`
 *
 * Hooks standalone reutilizam estas mesmas funções puras (DRY — zero lógica
 * duplicada).
 *
 * Fail-open: todas as funções retornam `{ ok: true, action, message }`; nunca
 * lançam exceção. Toda falha vira log em stderr + action='skipped' ou 'none'.
 *
 * Standalone (zero deps): só `node:fs`, `node:path`, `node:child_process`.
 * Funciona sem o prismanage no PATH.
 */
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

const MARKER_REL = path.join('.prismanage', 'ide-worktree.json');

// ─── Pure helpers (exportadas p/ reuso em hooks standalone e testes) ─────────

/**
 * Lê o marker `.prismanage/ide-worktree.json` a partir da raiz do repo.
 * Retorna null se ausente, ilegível ou com formato inválido.
 * @param {string} repoRoot
 * @returns {{ path: string, branch: string, editor?: string }|null}
 */
export function readIdeMarker(repoRoot) {
  try {
    const raw = fs.readFileSync(path.join(repoRoot, MARKER_REL), 'utf-8');
    const parsed = JSON.parse(raw);
    if (
      parsed
      && typeof parsed === 'object'
      && typeof parsed.path === 'string'
      && typeof parsed.branch === 'string'
    ) {
      return parsed;
    }
  } catch { /* marker ausente ou corrompido — fail-open */ }
  return null;
}

/**
 * Escreve o marker IDE de forma atômica (tmp + rename). Best-effort.
 * @param {string} repoRoot
 * @param {{ path: string, branch: string, editor?: string }} data
 */
export function writeIdeMarker(repoRoot, data) {
  try {
    const markerPath = path.join(repoRoot, MARKER_REL);
    fs.mkdirSync(path.dirname(markerPath), { recursive: true });
    const tmp = `${markerPath}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(data, null, 2) + '\n', 'utf-8');
    fs.renameSync(tmp, markerPath);
  } catch { /* best-effort */ }
}

/**
 * `git status --porcelain` vazio = árvore limpa.
 * @param {string} wtPath
 * @returns {boolean}
 */
export function isTreeClean(wtPath) {
  const r = spawnSync('git', ['status', '--porcelain'], {
    cwd: wtPath,
    encoding: 'utf-8',
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  return r.status === 0 && (r.stdout || '').trim() === '';
}

/**
 * Branch atual de uma worktree. Retorna null se detached ou não-repo.
 * @param {string} wtPath
 * @returns {string|null}
 */
export function currentBranch(wtPath) {
  const r = spawnSync('git', ['rev-parse', '--abbrev-ref', 'HEAD'], {
    cwd: wtPath,
    encoding: 'utf-8',
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  if (r.status !== 0) return null;
  const out = (r.stdout || '').trim();
  if (!out || out === 'HEAD') return null; // detached
  return out;
}

/**
 * `git checkout --detach HEAD` na worktree. Fail-open: retorna { ok, stderr }.
 * @param {string} wtPath
 * @returns {{ ok: boolean, stderr?: string }}
 */
export function detachHead(wtPath) {
  const r = spawnSync('git', ['checkout', '--detach', 'HEAD'], {
    cwd: wtPath,
    encoding: 'utf-8',
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  if (r.status === 0) return { ok: true };
  return { ok: false, stderr: (r.stderr || '').trim() };
}

/**
 * `git checkout <branch>` na worktree IDE. Fail-open: retorna { ok, stderr }.
 * @param {string} wtPath
 * @param {string} branch
 * @returns {{ ok: boolean, stderr?: string }}
 */
export function checkoutBranch(wtPath, branch) {
  const r = spawnSync('git', ['checkout', branch], {
    cwd: wtPath,
    encoding: 'utf-8',
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  if (r.status === 0) return { ok: true };
  return { ok: false, stderr: (r.stderr || '').trim() };
}

/**
 * Resolve o path da raiz do repo a partir de `cwd`.
 * 1. `cwd` (diretado pelo chamador) — se tiver marker, é o root
 * 2. `git rev-parse --show-toplevel` (fallback para repos sem marker ainda)
 * 3. null (não-repo → nenhum marker)
 * @param {string} [cwd]
 * @returns {string|null}
 */
export function resolveRepoRoot(cwd) {
  const start = cwd || process.cwd();
  if (fs.existsSync(path.join(start, MARKER_REL))) return start;
  const r = spawnSync('git', ['rev-parse', '--show-toplevel'], {
    cwd: start,
    encoding: 'utf-8',
    stdio: ['ignore', 'pipe', 'ignore'],
  });
  if (r.status === 0 && r.stdout?.trim()) return path.resolve(r.stdout.trim());
  return null;
}

// ─── Entry points (chamados por done.mjs e hooks standalone) ─────────────────

/**
 * Pré-merge: detacha a worktree IDE se estiver com checkout na branch de
 * integração (`integ`). Fail-open (nunca lança).
 *
 * Chamado por:
 *   - `done.mjs` ANTES do `gh pr merge` (mecanismo PRINCIPAL — o único que
 *     dispara no fluxo automatizado)
 *   - `hooks/pre-merge-ide.mjs` (feature complementar p/ `git merge` local
 *     manual; reutiliza esta mesma função pura — DRY)
 *
 * Validações:
 *   - marker existe e é válido
 *   - marker.branch === integ (só detacha se a IDE estiver na branch que vai
 *     ser merged; evita interferir em uso deliberado de outra branch)
 *   - IDE está de fato com checkout em `integ` (não já detached / outra branch)
 *   - árvore limpa (não detacha IDE suja — usuário precisaria resolver)
 *
 * @param {string} repoRoot — raiz do repo (onde está .prismanage/ide-worktree.json)
 * @param {string} [integ='master'] — branch de integração; só detacha se a IDE
 *   estiver nesta branch. Default 'master' (convenção do repositório).
 * @returns {{ ok: true, action: 'detached'|'skipped'|'none', message?: string }}
 */
export function preMergeDetach(repoRoot, integ = 'master') {
  if (!repoRoot) return { ok: true, action: 'none' };

  const marker = readIdeMarker(repoRoot);
  if (!marker) return { ok: true, action: 'none' };

  // Só detacha quando a IDE está exatamente na branch de integração que vai
  // ser merged. Se o marker aponta p/ outra branch, o usuário mudou
  // deliberadamente — não interferimos.
  if (marker.branch !== integ) {
    return {
      ok: true,
      action: 'skipped',
      message: `marker.branch=${marker.branch} !== integ=${integ}`,
    };
  }

  const idePath = marker.path;
  if (!fs.existsSync(idePath)) return { ok: true, action: 'none' };

  const branch = currentBranch(idePath);
  if (branch !== integ) {
    return {
      ok: true,
      action: 'skipped',
      message: `IDE não está em ${integ} (está em ${branch ?? 'detached'})`,
    };
  }

  if (!isTreeClean(idePath)) {
    process.stderr.write(`pre-merge-ide: worktree IDE suja — pulando detach (e pulando re-attach)\n`);
    return { ok: true, action: 'skipped', message: 'árvore IDE suja' };
  }

  const d = detachHead(idePath);
  if (!d.ok) {
    process.stderr.write(`pre-merge-ide: falha ao detachar: ${d.stderr} — seguindo sem re-attach\n`);
    return { ok: true, action: 'skipped', message: `detach falhou: ${d.stderr}` };
  }
  return { ok: true, action: 'detached', message: 'Worktree IDE detached antes do merge' };
}

/**
 * Pós-merge: re-attacha a worktree IDE na branch de integração (`integ`) após
 * o merge. Fail-open (nunca lança).
 *
 * Chamado por:
 *   - `done.mjs` DEPOIS do `detachAtRef` (mecanismo PRINCIPAL)
 *   - `hooks/post-merge-ide.mjs` (feature complementar p/ `git merge` local)
 *
 * Atualiza o marker preservando o campo `editor` (idempotente).
 *
 * @param {string} repoRoot
 * @param {string} [integ='master'] — branch de integração; só re-attacha se
 *   marker.branch === integ.
 * @returns {{ ok: true, action: 'reattached'|'skipped'|'none', message?: string }}
 */
export function postMergeReattach(repoRoot, integ = 'master') {
  if (!repoRoot) return { ok: true, action: 'none' };

  const marker = readIdeMarker(repoRoot);
  if (!marker) return { ok: true, action: 'none' };

  if (marker.branch !== integ) {
    return {
      ok: true,
      action: 'skipped',
      message: `marker.branch=${marker.branch} !== integ=${integ}`,
    };
  }

  const idePath = marker.path;
  if (!fs.existsSync(idePath)) return { ok: true, action: 'none' };

  const co = checkoutBranch(idePath, integ);
  if (!co.ok) {
    process.stderr.write(
      `post-merge-ide: falha ao re-attachar em ${integ}: ${co.stderr} — rode: prismanage agent sync ide\n`,
    );
    return { ok: true, action: 'skipped', message: `checkout falhou: ${co.stderr}` };
  }

  // Atualiza o marker (branch: integ, path inalterado; preserva editor se houver).
  const updated = { path: marker.path, branch: integ };
  if (marker.editor) updated.editor = marker.editor;
  writeIdeMarker(repoRoot, updated);

  return { ok: true, action: 'reattached', message: `Worktree IDE re-attachada em ${integ}` };
}
