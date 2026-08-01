/**
 * agent/sync/ide.mjs — Cria/atualiza worktree IDE (worktrees/ide) com checkout
 * de master, para o usuário abrir no VS Code sem ver "detached HEAD" no dir
 * principal (modelo master-fixo).
 *
 * Comando: prismanage agent sync ide [--dry-run] [--workspace] [--force] [--editor <name>]
 *
 * Fluxo:
 *   1. Cria/atualiza worktrees/ide com checkout da branch de integração (master)
 *   2. Registra em .prismanage/ide-worktree.json ({ path, branch, editor? }) — runtime, gitignored
 *   3. Abre o editor na worktree (--editor <name> → específico; sem flag → auto-detect)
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
import { openEditor, defaultProcessPort } from '../lib/ide-editor.mjs';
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

/**
 * Resolve o nome do editor para gravar no marker.
 * Prioridade: flag --editor > editor já gravado no marker > null (auto-detect).
 * @param {object} ctx
 * @returns {string|null}
 */
function resolveEditorForMarker(ctx) {
  const editorFlag = ctx.args.flags?.editor;
  if (editorFlag && typeof editorFlag === "string" && editorFlag !== "true" && editorFlag !== "false") {
    return editorFlag;
  }
  const existing = readIdeMarker(ctx);
  return existing?.editor || null;
}

/**
 * Escreve o marker IDE incluindo campo `editor` (se resolvido).
 * @param {object} ctx
 * @param {string} wtPath
 * @param {string} branch
 */
function writeMarkerWithEditor(ctx, wtPath, branch) {
  const editor = resolveEditorForMarker(ctx);
  const data = { path: wtPath, branch };
  if (editor) data.editor = editor;
  writeIdeMarker(ctx, data);
}

/**
 * Abre o editor na worktree após sucesso (não em dry-run).
 * Anexa o resultado ao `result` e retorna o objeto modificado.
 * @param {object} result
 * @param {object} ctx
 * @returns {object}
 */
function maybeOpenEditor(result, ctx) {
  if (!result.ok || result.dry_run) return result;
  const processPort = ctx._processPort ?? defaultProcessPort();
  const editorName = resolveEditorForMarker(ctx);
  const openResult = openEditor(result.path, editorName, processPort);
  return {
    ...result,
    message: `${result.message} · ${openResult.message}`,
    editor: openResult,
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

    // ─── L4 Health Check (--check / --check --fix) ───────────────────────
    if (flags.check) {
      const { defaultGitPort, defaultFsPort } = await import('./ide-ports.mjs');
      const { checkHealth, autoHeal } = await import('./ide-health.mjs');
      const deps = {
        gitPort: ctx._gitPort ?? defaultGitPort(),
        fsPort: ctx._fsPort ?? defaultFsPort(),
      };
      const report = checkHealth(deps, ctx);

      if (flags.fix) {
        const healResult = autoHeal(deps, ctx, report.issues);
        return {
          ok: healResult.ok,
          message: healResult.message,
          health: report,
          heal: healResult,
        };
      }

      return {
        ok: report.ok,
        message: report.ok
          ? 'Health check: worktree IDE íntegra'
          : `Health check: ${report.issues.length} issue(s) detectado(s)`,
        health: report,
        fix_hint: report.ok ? undefined : 'Rode com --fix para corrigir issues fixáveis automaticamente',
      };
    }

    // ─── L2 Watcher (--watch / --watch --daemon / --stop) ────────────────
    if (flags.stop) {
      const { defaultPidPort, defaultLogPort, stopWatcher: stop } = await import('./ide-watch.mjs');
      const { watcherPidPath } = await import('./ide-watch.mjs');
      const pidFile = watcherPidPath(ctx);
      const pidPort = ctx._pidPort ?? defaultPidPort(pidFile);
      const logPort = ctx._logPort ?? defaultLogPort();
      const result = stop(pidPort, logPort);
      return { ok: result.ok, message: result.message };
    }

    if (flags.watch) {
      const { defaultGitPort, defaultPidPort, defaultLogPort, fileLogPort, startWatcher, startWatcherDaemon, watcherPidPath } = await import('./ide-watch.mjs');
      const existingWt = findIdeWorktree(ctx);
      if (!existingWt) {
        return {
          ok: false,
          message: 'Worktree IDE não existe. Rode `prismanage agent sync ide` primeiro para criá-la.',
          fix_hint: 'O watcher requer a worktree IDE já criada.',
        };
      }
      const cfg = agentConfig(ctx);
      const intb = cfg.integrationBranch;
      const pidFile = watcherPidPath(ctx);
      const interval = Number(flags.interval) || 5000;

      if (flags.daemon) {
        const logFile = pidFile.replace(/\.pid$/, '.log');
        const result = startWatcherDaemon({
          idePath: existingWt,
          integrationBranch: intb,
          interval,
          pidFile,
          logFile,
        });
        return { ok: result.ok, message: result.message, pid: result.pid };
      }

      // Foreground: bloqueia até Ctrl+C
      const deps = {
        gitPort: ctx._gitPort ?? defaultGitPort(),
        pidPort: ctx._pidPort ?? defaultPidPort(pidFile),
        logPort: ctx._logPort ?? defaultLogPort(),
      };
      log.info(`Iniciando watcher (foreground, Ctrl+C para parar)...`);
      startWatcher(deps, { idePath: existingWt, integrationBranch: intb, interval });
      // startWatcher é bloqueante (loop com setTimeout + signal handlers)
      // Nunca chega aqui em condições normais (process.exit no SIGINT)
      return { ok: true, message: 'Watcher encerrado.' };
    }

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
        writeMarkerWithEditor(ctx, existingWt, intb);

        return maybeOpenEditor(maybeWriteWorkspace({
          ok: true,
          message: `Worktree IDE pronta em ${existingWt} (branch ${intb})`,
          details: [
            behind > 0 ? 'Atualizada (fast-forward)' : `Já estava no topo de ${intb}`,
          ],
          path: existingWt, branch: intb, changed: false,
        }, flags), ctx);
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
      writeMarkerWithEditor(ctx, existingWt, intb);
      log.info(`Worktree IDE reposicionada: ${currentBranch ?? 'detached'} → ${intb}`);
      return maybeOpenEditor(maybeWriteWorkspace({
        ok: true,
        message: `Worktree IDE pronta em ${existingWt} (branch ${intb})`,
        details: [`Reposicionada de "${currentBranch ?? 'detached'}" para ${intb}`],
        path: existingWt, branch: intb, changed: true,
      }, flags), ctx);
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
      const editorHint = flags.editor
        ? `Editor: ${flags.editor}`
        : 'Editor: auto-detect (ou --editor <name>)';
      return {
        ok: true, dry_run: true,
        message: `[dry-run] Criaria worktree IDE em ${wtPath} (branch ${intb}).`,
        details: [
          `git worktree add ${wtPath} ${intb}`,
          `Marker: ${ideMarkerPath(ctx)}`,
          editorHint,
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

    writeMarkerWithEditor(ctx, wtPath, intb);

    return maybeOpenEditor(maybeWriteWorkspace({
      ok: true,
      message: `Worktree IDE criada em ${wtPath} (branch ${intb})`,
      details: [
        `git worktree add ${wtPath} ${intb}`,
        `Marker gravado: ${ideMarkerPath(ctx)}`,
        `Modelo master-fixo: o dir principal continua detached; a worktree IDE segura ${intb} para o editor.`,
      ],
      path: wtPath, branch: intb, changed: true,
    }, flags), ctx);
  },
};
