/**
 * agent/lib/provision.mjs — Provisiona worktree isolada registrada.
 *
 * Extraído de agent/sync/start.mjs (decisão D-06) — consumido por
 * `agent sync start` E `github sync start` (worktree-first).
 *
 * NÃO contém lógica de naming: branch e name vêm resolvidos do caller.
 *
 * Fix #365: ancora worktrees SEMPRE na raiz principal (mainWorktreePath),
 * independente do cwd. Antes, rodar a partir de worktree vinculada criava
 * worktrees aninhadas (efeito colateral do PR #338, que mudou paths.root
 * de "repo raiz" para "worktree atual").
 *
 * Refator #372: ports & adapters — I/O injetado via GitPort/ShellPort
 * (3º parâmetro opcional `deps`). Zero import direto de `node:fs` ou
 * `lib/git.mjs` neste arquivo. Callers inalterados (default factories).
 */

import { join, dirname, isAbsolute, resolve, relative, sep } from 'node:path';
import { spawn } from 'node:child_process';

import { generateNonce, claimSession } from './session.mjs';
import { provisionNodeModules } from './node-modules-link.mjs';
import { agentConfig, mainWorktreePath, worktreePath, worktreesRoot, sameDir } from './worktree.mjs';
import { createDefaultGitPort, createDefaultShellPort } from './contracts/worktree-ports.mjs';

// ─── helpers de install ───────────────────────────────────────────────────────

/**
 * Resolve o binário pnpm de forma segura entre plataformas.
 * No Windows, pnpm é shim .cmd: `spawn('pnpm')` dá ENOENT e `spawn('pnpm.cmd')`
 * sem shell lança EINVAL síncrono no Node ≥20.12 (CVE-2024-27980 — mesma lição
 * de release/lib/npm-exec.mjs). Saída: shell:true com args ESTÁTICOS (literais
 * fixos + cwd derivado = zero superfície de injeção; review #7 c2, opção 2).
 * @returns {string}
 */
const PNPM_BIN = 'pnpm';
const PNPM_NEEDS_SHELL = process.platform === 'win32';

/**
 * Roda um comando com streaming de progresso (última linha visível no stderr).
 * Resolve com o código de saída; nunca lança exceção.
 *
 * @param {string} program
 * @param {string[]} args
 * @param {{ cwd: string, log: object }} opts
 * @returns {Promise<{ ok: boolean, lastLine: string, code: number }>}
 */
function runStreaming(program, args, { cwd, log }) {
  return new Promise((resolve) => {
    // spawn() pode lançar SINCRONAMENTE (ex.: EINVAL de .cmd no Node ≥20.12),
    // antes do handler 'error' existir — o try/catch honra o contrato
    // "nunca lança exceção" desta função (review #7 c2).
    let child;
    try {
      child = spawn(program, args, {
        cwd,
        stdio: ['ignore', 'pipe', 'pipe'],
        shell: PNPM_NEEDS_SHELL && program === PNPM_BIN,
        env: { ...process.env },
      });
    } catch (err) {
      resolve({ ok: false, lastLine: err.message, code: 1 });
      return;
    }

    let lastLine = '';
    const onData = (chunk) => {
      const text = String(chunk);
      const lines = text.split(/\r?\n/).filter((l) => l.trim());
      if (lines.length) lastLine = lines[lines.length - 1];
      // Imprime a última linha visível no stderr (progresso)
      log.info(lastLine.slice(0, 120));
    };

    child.stdout?.on('data', onData);
    child.stderr?.on('data', onData);

    child.once('error', (err) => {
      resolve({ ok: false, lastLine: err.message, code: 1 });
    });

    child.once('close', (code) => {
      resolve({ ok: code === 0, lastLine, code: code ?? 1 });
    });
  });
}

/**
 * Executa pnpm install + prisma generate na worktree, com streaming.
 * Falha = warn não-mudo; worktree continua criada.
 *
 * @param {{ wtPath: string, repoRoot: string, log: object, shellPort: import('./contracts/worktree-ports.mjs').ShellPort }} opts
 * @returns {Promise<string[]>} linhas de detalhe para o resultado
 */
async function runInstall({ wtPath, repoRoot: _repoRoot, log, shellPort }) {
  const details = [];

  // pnpm install --prefer-offline
  log.info('--install: rodando pnpm install --prefer-offline...');
  const installResult = await runStreaming(PNPM_BIN, ['install', '--prefer-offline'], { cwd: wtPath, log });
  if (installResult.ok) {
    details.push('pnpm install: ok');
  } else {
    const msg = `pnpm install falhou (código ${installResult.code}): ${installResult.lastLine}`;
    log.warn(msg);
    details.push(`AVISO: ${msg}`);
    details.push('Execute manualmente: cd ' + wtPath + ' && pnpm install');
    return details; // não tenta prisma se install falhou
  }

  // prisma generate — apenas se schema existir
  const schemaPath = join(wtPath, 'prisma', 'schema.prisma');
  if (await shellPort.exists(schemaPath)) {
    log.info('--install: rodando pnpm exec prisma generate...');
    const prismaResult = await runStreaming(PNPM_BIN, ['exec', 'prisma', 'generate'], { cwd: wtPath, log });
    if (prismaResult.ok) {
      details.push('prisma generate: ok');
    } else {
      const msg = `prisma generate falhou (código ${prismaResult.code}): ${prismaResult.lastLine}`;
      log.warn(msg);
      details.push(`AVISO: ${msg}`);
      details.push('Execute manualmente: cd ' + wtPath + ' && pnpm exec prisma generate');
    }
  }

  return details;
}

// ─── provisionamento de worktree ───────────────────────────────────────────────

/**
 * Provisiona uma worktree isolada registrada: worktree add -b, registry,
 * .agent-owner (nonce + exclude + claimSession), .env, node_modules link,
 * install opcional. Extraído de agent/sync/start.mjs (D-06) — consumido por
 * `agent sync start` E `github sync start` (worktree-first).
 * NÃO contém lógica de naming: branch e name vêm resolvidos do caller.
 *
 * @param {object} ctx — contexto (paths, log)
 * @param {object} opts — opções (name, branch, wtPath, base, task, noSync, noEnv, noNodeModules, install)
 * @param {{ gitPort?: import('./contracts/worktree-ports.mjs').GitPort, shellPort?: import('./contracts/worktree-ports.mjs').ShellPort }} deps
 *   Ports injetados (default: factories canônicas de worktree-ports.mjs).
 * @returns {Promise<{ ok: true, path, branch, base, details: string[] } | { ok: false, message, fix_hint? }>}
 */
export async function provisionWorktree(ctx, opts, deps = {}) {
  const gitPort = deps.gitPort ?? createDefaultGitPort();
  const shellPort = deps.shellPort ?? createDefaultShellPort();

  const { paths, log } = ctx;
  const {
    name,
    branch,
    wtPath: optsWtPath,
    base: explicitBase,
    task,
    noSync,
    noEnv,
    noNodeModules,
    install: doInstall,
  } = opts;

  const cfg = agentConfig(ctx);

  // D-02: worktrees de agente SEMPRE ancoram na raiz principal, independente do cwd.
  // Sem isto, rodar `agent sync start` a partir de worktree vinculada (ex.: worktrees/ide)
  // cria worktrees aninhadas (efeito colateral do PR #338: paths.root passou a significar
  // "worktree atual", não "repo raiz"). As funções canônicas mainWorktreePath/worktreePath
  // já implementam essa âncora estável via `git worktree list --porcelain`.
  const mainRoot = mainWorktreePath(ctx);
  // DRY: caller (ex.: agent/sync/start.mjs) já calculou wtPath — aceita-o como
  // parâmetro e só recalcula como fallback (backward compat com github/sync/start.mjs
  // e outros callers que não passam wtPath). Fix #373.
  let wtPath;
  try {
    wtPath = optsWtPath ?? worktreePath(ctx, name || branch);
  } catch (err) {
    return { ok: false, message: `provision: ${err.message}`, fix_hint: 'Use um nome simples de agente (sem /, .. ou caminho absoluto).' };
  }
  const repoRoot = mainRoot;

  // Contenção: wtPath (derivado OU fornecido pelo caller) SEMPRE dentro de
  // worktrees/ da raiz principal. Sem isto, um caller com path escapado criava
  // worktree fora da árvore gerenciada (remove/prune nunca a encontrariam).
  {
    const wtRoot = worktreesRoot(ctx);
    const rel = relative(resolve(wtRoot), resolve(wtPath));
    if (!rel || rel === '..' || rel.startsWith(`..${sep}`) || isAbsolute(rel)) {
      return {
        ok: false,
        message: `provision: worktree path "${wtPath}" está fora de ${wtRoot}`,
        fix_hint: 'A worktree deve nascer em worktrees/<nome> sob a raiz principal do repo.',
      };
    }
  }

  // Hard-fail de âncora (substitui warn do PR #366): CWD DIFERENTE da raiz principal
  // é erro de programação do caller — retornar ok:false evita worktree aninhada silenciosa.
  // Fora de repo git, mainWorktreePath cai em paths.root (fallback) e o check passa.
  // sameDir: no Windows paths.root pode vir com case diferente do git (falso hard-fail).
  if (!sameDir(paths.root, mainRoot)) {
    return {
      ok: false,
      message: `provision: CWD nao e raiz principal (CWD=${paths.root} → main=${mainRoot}); worktree nasceria aninhada`,
      fix_hint: `Rode 'agent sync start' a partir da raiz principal do repo (worktree master).`,
    };
  }

  // Base da worktree: --base explicito vence; senao, com autoSync, faz git fetch
  // e nasce de origin/<branch de integracao> (worktree fresca). --no-sync desliga.
  const explicitBaseTrimmed = explicitBase == null ? null : String(explicitBase).trim();
  if (explicitBase != null && !explicitBaseTrimmed) {
    return {
      ok: false,
      message: 'provision: base explícita vazia ("--base" sem ref).',
      fix_hint: `Informe uma ref existente ou omita --base (padrão: ${cfg.integrationBranch}).`,
    };
  }
  const base = explicitBaseTrimmed ?? (noSync ? cfg.integrationBranch : gitPort.freshBaseRef(ctx, cfg.integrationBranch, { cwd: repoRoot, log }));
  // Base local silenciosa (—no-sync ou fetch indisponível): o caller só exibe
  // "base master" e ninguém percebe que pode estar stale. Vira detalhe visível.
  let baseNote = null;
  if (!explicitBaseTrimmed && noSync) {
    baseNote = `Base local "${base}" (--no-sync: sem fetch; pode estar desatualizada em relação ao remoto)`;
    log.warn(`provision: ${baseNote}`);
  } else if (!explicitBaseTrimmed && !noSync && base === cfg.integrationBranch) {
    baseNote = `AVISO: base local "${base}" (fetch indisponível; pode estar desatualizada)`;
  }

  // Base inexistente: falha ANTES de qualquer criação, com mensagem clara
  // (sem depender do stderr do `worktree add`).
  const baseCheck = gitPort.exec(['rev-parse', '--verify', '--quiet', `${base}^{commit}`], { cwd: repoRoot, allowFail: true });
  if (!baseCheck.ok) {
    return {
      ok: false,
      message: `provision: base "${base}" não existe localmente.`,
      fix_hint: `Confira a ref (git rev-parse ${base}) ou sincronize: git fetch origin ${cfg.integrationBranch}.`,
    };
  }

  // Branch remota homônima (remote-tracking) que NÃO é ancestral da base:
  // criar a local aqui nasceria condenada — o push posterior seria rejeitado
  // (non-fast-forward) e o trabalho remoto ficaria invisível. Bloqueia antes
  // de criar qualquer coisa. Ancestral/igual à base → push seria FF, libera.
  if (branch) {
    const allRefs = gitPort.exec(['for-each-ref', '--format=%(refname)'], { cwd: repoRoot, allowFail: true });
    const remoteRef = allRefs.ok
      ? allRefs.stdout.split(/\r?\n/).map((s) => s.trim()).find((r) => r.startsWith('refs/remotes/') && r.endsWith(`/${branch}`))
      : null;
    if (remoteRef) {
      const anc = gitPort.exec(['merge-base', '--is-ancestor', remoteRef, base], { cwd: repoRoot, allowFail: true });
      if (!anc.ok) {
        const remoteBranch = remoteRef.replace('refs/remotes/', '');
        return {
          ok: false,
          message: `provision: branch remota ${remoteBranch} já existe e não é ancestral da base "${base}" — criar ${branch} aqui quebraria o push depois.`,
          fix_hint: `Recupere a branch remota (ex.: git checkout -t ${remoteBranch}) ou apague-a no remoto se o trabalho dela deve ser descartado.`,
        };
      }
    }
  }

  // git worktree add -b <branch> <path> <base>
  const res = gitPort.exec(['worktree', 'add', '-b', branch, wtPath, base], { cwd: repoRoot, allowFail: true });
  if (!res.ok) {
    return {
      ok: false,
      message: `Falha ao criar worktree: ${res.stderr || res.stdout}`,
      fix_hint: `Confira se a base "${base}" existe (git rev-parse ${base}).`,
    };
  }

  // Registry — registra no metadata local (usado por agent sync list/status/remove)
  // NOTA: github sync start NÃO usa registry (issue-based), mas a helper compartilhada
  // registra para permitir sync remove/finish/worktree check sem duplicar lógica.
  const { registrySet } = await import('./worktree.mjs');
  registrySet(ctx, name || branch, { base, task, branch, path: wtPath, createdAt: new Date().toISOString() });

  // Acumula detalhes opcionais (.env, node_modules, install) p/ exibir no final.
  const details = [];
  if (baseNote) details.push(baseNote);

  // .agent-owner: marca a posse da worktree com nonce único por sessão.
  // O pre-commit BLOQUEIA commits de qualquer sessão que não possua o nonce
  // em ~/.senescal/sessions/<nonce>. Arquivo local (não commitado).
  const nonce = generateNonce();
  try {
    const ownerFile = join(wtPath, '.agent-owner');
    await shellPort.writeFile(ownerFile, JSON.stringify({ name: name || branch, task, branch, nonce, createdAt: new Date().toISOString() }, null, 2), 'utf-8');

    // Exclui do tracking via o exclude local da worktree.
    // git rev-parse --git-path info/exclude na própria worktree retorna o
    // caminho correto independente da topologia (.git dir vs arquivo).
    // Cria info/ se não existir; operação idempotente.
    // --git-path pode retornar caminho ABSOLUTO (comum no Windows/worktrees);
    // join(wtPath, absoluto) gerava caminho inválido e o erro morria mudo
    // (bug pego em verificação de campo pós-v0.4.0, issue #3).
    const rawGitPath = gitPort.exec(['rev-parse', '--git-path', 'info/exclude'], { cwd: wtPath, allowFail: true });
    const trimmed = rawGitPath.ok ? rawGitPath.stdout.trim() : '';
    const excludeFile = trimmed
      ? (isAbsolute(trimmed) ? trimmed : join(wtPath, trimmed))
      : join(repoRoot, '.git', 'worktrees', name || branch, 'info', 'exclude');
    const excludeEntry = '\n# worktree owner marker (local, nao commitar)\n.agent-owner\n';
    let excludeNote;
    try {
      const excludeDir = dirname(excludeFile);
      if (!(await shellPort.exists(excludeDir))) await shellPort.mkdir(excludeDir, { recursive: true });
      const existing = (await shellPort.exists(excludeFile)) ? await shellPort.readFile(excludeFile, 'utf-8') : '';
      if (!existing.includes('.agent-owner')) await shellPort.writeFile(excludeFile, existing + excludeEntry, 'utf-8');
    } catch (err) {
      // best-effort, mas NUNCA mudo: falha aparece no resultado do comando.
      excludeNote = `aviso: exclude do .agent-owner falhou (${err.message})`;
    }
    if (excludeNote) {
      log.warn(excludeNote);
      details.push(`AVISO: ${excludeNote}`);
    }

    // Registra o nonce no disco da máquina criadora (~/.senescal/sessions/<nonce>)
    // claimSession devolve false em falha — tratar como erro (cai no catch abaixo).
    if (!claimSession(nonce)) throw new Error('claimSession falhou ao registrar o nonce em ~/.senescal/sessions/');
  } catch (err) {
    // Best-effort (não desfaz a worktree), mas NUNCA mudo: sem .agent-owner o
    // pre-commit bloqueia todo commit na worktree — o dono precisa saber.
    const msg = `aviso: .agent-owner falhou (${err.message}) — commits na worktree serão bloqueados pelo pre-commit`;
    log.warn(msg);
    details.push(`AVISO: ${msg}`);
  }

  // ── Cópia de .env (best-effort, default ativo; --no-env desliga) ──────────
  if (!noEnv) {
    const rootEnv = join(repoRoot, '.env');
    const wtEnv = join(wtPath, '.env');
    if ((await shellPort.exists(rootEnv)) && !(await shellPort.exists(wtEnv))) {
      try {
        await shellPort.copyFile(rootEnv, wtEnv);
        details.push('.env copiado da raiz para a worktree');
      } catch (err) {
        log.warn(`aviso: falha ao copiar .env (${err.message})`);
        details.push(`AVISO: .env não copiado (${err.message})`);
      }
    }
  }

  // ── Link de node_modules (best-effort, default ativo; --no-node-modules desliga) ──
  // Worktree nasce sem node_modules (gitignored) → tsc -b/vitest/pre-commit
  // falham. Junction (Windows) / symlink de dir (Unix) apontando pro
  // node_modules do dir principal: alternativa LEVE ao --install (pnpm completo).
  // Pulado quando --install (que cria node_modules real na worktree).
  if (!noNodeModules && !doInstall) {
    const nm = provisionNodeModules(repoRoot, wtPath);
    if (nm.linked.length) {
      details.push(`node_modules linkado (junction/symlink): ${nm.linked.map((d) => d || '(raiz)').join(', ')}`);
    }
    for (const f of nm.failed) {
      log.warn(`aviso: link de node_modules "${f.rel || '(raiz)'}" falhou (${f.error})`);
      details.push(`AVISO: node_modules "${f.rel || '(raiz)'}" não linkado (${f.error})`);
    }
  }

  // ── --install: pnpm install + prisma generate ─────────────────────────────
  if (doInstall) {
    const installDetails = await runInstall({ wtPath, repoRoot, log, shellPort });
    details.push(...installDetails);
  }

  return {
    ok: true,
    path: wtPath,
    branch,
    base,
    details,
  };
}
