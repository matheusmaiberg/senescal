/**
 * agent/sync/ide.mjs — Cria/atualiza worktree IDE (worktrees/ide) com checkout
 * de master, para o usuário abrir no VS Code sem ver "detached HEAD" no dir
 * principal (modelo master-fixo).
 *
 * Comando: prismanage agent sync ide [--dry-run] [--workspace] [--force]
 *
 * Fluxo:
 *   1. Cria/atualiza worktrees/ide com checkout da branch de integração (master)
 *   2. Registra em .prismanage/ide-worktree.json ({ path, branch }) — runtime, gitignored
 *   3. Imprime o path absoluto (para o usuário abrir no VS Code: `code <path>`)
 *   4. Se já existe e está em master: só imprime o path (refresh idempotente)
 *   5. Se já existe mas está atrás: faz pull/rebase (fast-forward)
 *   6. Se já existe em outra branch/detached: reposiciona em master (se árvore limpa)
 *   7. Se --workspace: gera .vscode/settings.json + tasks.json na worktree
 *
 * Bypass do hook lock: o comando é prismanage (não cru), então o hook permite
 * mesmo quando o dir principal está sujo (pretool-prismanage-lock).
 *
 * severity: 'error'  ·  when: ['manual']
 */

import fs from 'node:fs';
import path from 'node:path';
import { git, isDirty } from '#lib/git';
import { agentConfig, worktreesRoot, mainWorktreePath } from '../lib/worktree.mjs';
import { writeWorkspace } from './ide-workspace.mjs';
import { detectPlatform, detectBashPath } from '#lib/vscode-profiles';

/** Nome canônico da worktree IDE (reservado, não pode colidir com nome de agente). */
export const IDE_NAME = 'ide';

/** Caminho do marker runtime (gitignored). */
export function ideMarkerPath(ctx) {
  return path.join(mainWorktreePath(ctx), '.prismanage', 'ide-worktree.json');
}

/** Caminho da worktree IDE (derivado da mesma raiz das worktrees de agente). */
export function ideWorktreePath(ctx) {
  return path.join(worktreesRoot(ctx), IDE_NAME);
}

/** Lê o marker IDE (se existir e estiver íntegro). Retorna null se ausente/corrompido. */
function readIdeMarker(ctx) {
  const file = ideMarkerPath(ctx);
  try {
    const parsed = JSON.parse(fs.readFileSync(file, 'utf-8'));
    if (
      parsed && typeof parsed === 'object'
      && typeof parsed.path === 'string'
      && typeof parsed.branch === 'string'
    ) {
      return parsed;
    }
  } catch { /* marker ausente ou corrompido — recriar */ }
  return null;
}

/** Escreve o marker IDE de forma atômica (tmp + rename). */
function writeIdeMarker(ctx, data) {
  const file = ideMarkerPath(ctx);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2) + '\n', 'utf-8');
  fs.renameSync(tmp, file);
}

/**
 * Remove o marker IDE (quando a worktree deixa de existir). Best-effort:
 * falha silenciosa se o arquivo já não existir.
 */
export function clearIdeMarker(ctx) {
  try { fs.unlinkSync(ideMarkerPath(ctx)); } catch { /* já ausente */ }
}

/**
 * Detecta se a worktree IDE existe via `git worktree list` (fonte da verdade).
 * Pura, sem rede. Retorna o path resolvido se existir.
 * @param {object} ctx
 * @returns {string|null}
 */
function findIdeWorktree(ctx) {
  const target = path.resolve(ideWorktreePath(ctx));
  const out = git(['worktree', 'list', '--porcelain'], { cwd: ctx.paths.root, allowFail: true }).stdout;
  for (const block of out.split(/\n\n+/)) {
    for (const line of block.split('\n')) {
      if (line.startsWith('worktree ')) {
        if (path.resolve(line.slice(9)) === target) return target;
      }
    }
  }
  return null;
}

/**
 * Branch currently checked-out numa worktree (ou null se detached/inexistente).
 * @param {string} wtPath
 * @returns {{ branch: string|null, detached: boolean }}
 */
function currentBranchAt(wtPath) {
  const res = git(['rev-parse', '--abbrev-ref', 'HEAD'], { cwd: wtPath, allowFail: true });
  if (!res.ok || !res.stdout) return { branch: null, detached: true };
  if (res.stdout === 'HEAD') return { branch: null, detached: true };
  return { branch: res.stdout, detached: false };
}

/**
 * Aplica --workspace ao resultado de sucesso (se flag ativa e nao dry-run).
 * Anexa detalhes do workspace ao result e retorna o result modificado.
 * @param {object} result - Resultado do run (ok: true)
 * @param {object} flags - Flags do comando
 * @returns {object} result (possivelmente com workspace details anexados)
 */
function maybeWriteWorkspace(result, flags) {
  if (!result.ok || !flags?.workspace || result.dry_run) return result;
  const wsResult = writeWorkspace(
    { wtPath: result.path, bashPath: detectBashPath(), platform: detectPlatform() },
    { force: flags?.force === true },
  );
  return {
    ...result,
    message: `${result.message} · ${wsResult.message}`,
    details: [...(result.details || []), ...wsResult.details],
    workspace: wsResult,
  };
}

export default {
  name: 'agent-sync-ide',
  description: 'Cria/atualiza worktrees/ide em master (abrir no VS Code sem "detached HEAD")',
  when: ['manual'],
  supports_dry_run: true,

  async run(ctx) {
    const { log, args } = ctx;
    const { dryRun, flags } = args;
    const cfg = agentConfig(ctx);
    const intb = cfg.integrationBranch;
    const wtPath = ideWorktreePath(ctx);
    const existingWt = findIdeWorktree(ctx);

    // --- Worktree já existe ---
    if (existingWt) {
      const { branch: currentBranch, detached } = currentBranchAt(existingWt);

      // Já está em master → refresh idempotente (pull se estiver atrás).
      if (currentBranch === intb) {
        // Atualiza o remote-tracking antes de comparar (senão o merge --ff-only
        // usa um tracking velho e perde commits novos).
        git(['fetch', 'origin', intb], { cwd: existingWt, allowFail: true });
        const behindRes = git(['rev-list', '--left-right', '--count', `HEAD...origin/${intb}`], {
          cwd: existingWt, allowFail: true,
        });
        let behind = 0;
        if (behindRes.ok) {
          const parts = behindRes.stdout.split(/\s+/).map((n) => Number(n) || 0);
          // --left-right: parts[0] = ahead (HEAD), parts[1] = behind (origin).
          behind = parts[1] || 0;
        }

        if (behind > 0) {
          const dirt = isDirty(existingWt, { ignoreEol: true });
          if (dirt.dirty) {
            return {
              ok: false,
              message: `Worktree IDE (${existingWt}) tem mudanças não-commitadas (${dirt.staged}s/${dirt.modified}m/${dirt.untracked}u).`,
              fix_hint: `Commite/descarte as mudanças em ${existingWt} e rode de novo.`,
            };
          }
          if (dryRun) {
            return {
              ok: true, dry_run: true,
              message: `[dry-run] Worktree IDE já existe em ${intb}, puxaria ${behind} commit(s).`,
              details: [`Path: ${existingWt}`],
            };
          }
          // Fast-forward a partir do remote-tracking.
          const pull = git(['merge', '--ff-only', `origin/${intb}`], { cwd: existingWt, allowFail: true });
          if (pull.ok) {
            log.info(`Worktree IDE atualizada (${behind} commit(s))`);
          } else {
            log.warn(`fast-forward de origin/${intb} falhou (${pull.stderr || 'offline?'}) — ficando em ${intb} local`);
          }
        }

        // Garante o marker (pode estar corrompido/ausente).
        writeIdeMarker(ctx, { path: existingWt, branch: intb });

        return maybeWriteWorkspace({
          ok: true,
          message: `Worktree IDE pronta em ${existingWt} (branch ${intb})`,
          details: [
            behind > 0 ? 'Atualizada (fast-forward)' : `Já estava no topo de ${intb}`,
            `Abrir no VS Code: code ${existingWt}`,
          ],
          path: existingWt, branch: intb, changed: false,
        }, flags);
      }

      // Existe em outra branch/detached → reposicionar em master (se árvore limpa).
      const dirt = isDirty(existingWt, { ignoreEol: true });
      if (dirt.dirty) {
        return {
          ok: false,
          message: `Worktree IDE (${existingWt}) está em "${currentBranch ?? 'detached'}" com mudanças não-commitadas.`,
          fix_hint: `Commite/descarte em ${existingWt} ou remova a worktree (git worktree remove).`,
        };
      }
      if (dryRun) {
        return {
          ok: true, dry_run: true,
          message: `[dry-run] Reposicionaria worktree IDE de "${currentBranch ?? 'detached'}" para ${intb}.`,
          details: [`Path: ${existingWt}`],
        };
      }
      const co = git(['checkout', intb], { cwd: existingWt, allowFail: true });
      if (!co.ok) {
        return {
          ok: false,
          message: `Falha ao checkout ${intb} na worktree IDE: ${co.stderr}`,
          fix_hint: `Verifique se ${intb} existe (git branch -a) e o estado da worktree.`,
        };
      }
      writeIdeMarker(ctx, { path: existingWt, branch: intb });
      log.info(`Worktree IDE reposicionada: ${currentBranch ?? 'detached'} → ${intb}`);
      return maybeWriteWorkspace({
        ok: true,
        message: `Worktree IDE pronta em ${existingWt} (branch ${intb})`,
        details: [`Reposicionada de "${currentBranch ?? 'detached'}" para ${intb}`, `Abrir no VS Code: code ${existingWt}`],
        path: existingWt, branch: intb, changed: true,
      }, flags);
    }

    // --- Worktree NÃO existe — criar ---
    const hasIntLocal = git(['show-ref', '--verify', '--quiet', `refs/heads/${intb}`], {
      cwd: ctx.paths.root, allowFail: true,
    }).ok;
    if (!hasIntLocal) {
      const fetch = git(['fetch', 'origin', `${intb}:${intb}`], { cwd: ctx.paths.root, allowFail: true });
      if (!fetch.ok) {
        return {
          ok: false,
          message: `Branch "${intb}" não existe localmente e o fetch falhou: ${fetch.stderr || 'offline'}`,
          fix_hint: `Crie a branch: git fetch origin ${intb}:${intb}`,
        };
      }
    }

    if (dryRun) {
      return {
        ok: true, dry_run: true,
        message: `[dry-run] Criaria worktree IDE em ${wtPath} (branch ${intb}).`,
        details: [
          `git worktree add ${wtPath} ${intb}`,
          `Marker: ${ideMarkerPath(ctx)}`,
          `Abrir no VS Code: code ${wtPath}`,
        ],
      };
    }

    const add = git(['worktree', 'add', wtPath, intb], { cwd: ctx.paths.root, allowFail: true });
    if (!add.ok) {
      return {
        ok: false,
        message: `Falha ao criar worktree IDE: ${add.stderr}`,
        fix_hint: `Verifique se ${wtPath} está livre e tente de novo.`,
      };
    }

    writeIdeMarker(ctx, { path: wtPath, branch: intb });

    return maybeWriteWorkspace({
      ok: true,
      message: `Worktree IDE criada em ${wtPath} (branch ${intb})`,
      details: [
        `git worktree add ${wtPath} ${intb}`,
        `Marker gravado: ${ideMarkerPath(ctx)}`,
        `Abrir no VS Code: code ${wtPath}`,
        `Modelo master-fixo: o dir principal continua detached; a worktree IDE segura ${intb} para o VS Code.`,
      ],
      path: wtPath, branch: intb, changed: true,
    }, flags);
  },
};
