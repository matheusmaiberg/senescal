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

import { join, dirname, isAbsolute, resolve } from 'node:path';
import { spawn } from 'node:child_process';

import { generateNonce, claimSession } from './session.mjs';
import { provisionNodeModules } from './node-modules-link.mjs';
import { agentConfig, mainWorktreePath, worktreePath } from './worktree.mjs';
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
  const wtPath = optsWtPath ?? worktreePath(ctx, name || branch);
  const repoRoot = mainRoot;

  // Hard-fail de âncora (substitui warn do PR #366): CWD DIFERENTE da raiz principal
  // é erro de programação do caller — retornar ok:false evita worktree aninhada silenciosa.
  // Fora de repo git, mainWorktreePath cai em paths.root (fallback) e o check passa.
  if (resolve(paths.root) !== resolve(mainRoot)) {
    return {
      ok: false,
      message: `provision: CWD nao e raiz principal (CWD=${paths.root} → main=${mainRoot}); worktree nasceria aninhada`,
      fix_hint: `Rode 'agent sync start' a partir da raiz principal do repo (worktree master).`,
    };
  }

  // Base da worktree: --base explicito vence; senao, com autoSync, faz git fetch
  // e nasce de origin/<branch de integracao> (worktree fresca). --no-sync desliga.
  const base = explicitBase ?? (noSync ? cfg.integrationBranch : gitPort.freshBaseRef(ctx, cfg.integrationBranch, { cwd: repoRoot, log }));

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

  // .agent-owner: marca a posse da worktree com nonce único por sessão.
  // O pre-commit BLOQUEIA commits de qualquer sessão que não possua o nonce
  // em ~/.prismanage/sessions/<nonce>. Arquivo local (não commitado).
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
    if (excludeNote) log.warn(excludeNote);

    // Registra o nonce no disco da máquina criadora (~/.prismanage/sessions/<nonce>)
    claimSession(nonce);
  } catch { /* best-effort — não impede a criação da worktree */ }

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
