/**
 * agent/sync/start.mjs — Cria um agente: branch + worktree isolada.
 *
 * Comando: prismanage agent sync start <nome> [--base <ref>] [--task "descrição"]
 *          [--install] [--no-env] [--feature <slug>] [--owner "..."] [--prefix ...]
 *
 * Cada agente trabalha numa worktree própria (worktrees/<nome>) na branch
 * agent/<nome>, sem atropelar o working dir principal nem outros agentes.
 *
 * --feature : scaffolda/valida a spec em docs/especificacoes/<slug>/ no momento
 *             da criação da worktree. Aborta se a spec existir com metadados
 *             corrompidos (branch=master/main, owner="", prefix="").
 * --owner   : dono da spec (usado com --feature).
 * --prefix  : prefixo EARS da spec (usado com --feature).
 * --install : após criar a worktree, roda `pnpm install --prefer-offline`
 *             e, se prisma/schema.prisma existir, `pnpm exec prisma generate`.
 *             Streaming da última linha; falha = warn (worktree fica criada).
 * --no-env  : desliga a cópia automática de .env da raiz para a worktree.
 *             Por default, copia se .env existir na raiz e NÃO existir na worktree.
 */

import { existsSync, writeFileSync, readFileSync, mkdirSync, copyFileSync } from 'node:fs';
import nodePath from 'node:path';
import { join, isAbsolute, dirname } from 'node:path';
import { spawn } from 'node:child_process';
import {
  agentConfig,
  validateName,
  branchName,
  worktreePath,
  branchExists,
  registrySet,
  git,
  requireDetachedMain,
} from '../lib/worktree.mjs';
import { freshBaseRef } from '../../lib/git.mjs';
import { generateNonce, claimSession } from '../lib/session.mjs';
import { provisionNodeModules } from '../lib/node-modules-link.mjs';
import { specsConfig } from '#lib/specs';
import docsMakeSpec from '../../docs/make/spec.mjs';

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
 * @param {{ wtPath: string, repoRoot: string, log: object }} opts
 * @returns {Promise<string[]>} linhas de detalhe para o resultado
 */
async function runInstall({ wtPath, repoRoot: _repoRoot, log }) {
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
  if (existsSync(schemaPath)) {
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

/**
 * Parser mínimo de frontmatter YAML (formato --- ... ---).
 * Só suporta chave: valor simples — suficiente para validar metadados de spec.
 */
function parseFrontmatter(text) {
  const data = {};
  const m = text.match(/^---\r?\n([\s\S]*?)\r?\n---/);
  if (!m) return data;
  for (const line of m[1].split(/\r?\n/)) {
    const kv = line.match(/^(\S[^:]*?)\s*:\s*(.+)$/);
    if (!kv) continue;
    let v = kv[2].trim().replace(/\s+#.*$/, '').trim();
    v = v.replace(/^["']|["']$/g, '');
    data[kv[1].trim()] = v;
  }
  return data;
}

function isEmptyOrPlaceholder(val) {
  if (val === undefined || val === null) return true;
  const s = String(val).trim();
  if (s === '' || s === 'null' || s === 'undefined' || s === '""' || s === "''") return true;
  return /^(\{|\[)?\s*(TODO|FIXME|XXX|tbd|n\/a)\s*(\}|\])?$/i.test(s);
}

/**
 * Garante que a spec da feature exista e tenha metadados válidos.
 * Se não existir, scaffolda via docs/make/spec.
 * Se existir com metadados corrompidos (branch=master/main, owner/prefix vazio),
 * aborta para evitar propagar dados ruins.
 */
async function ensureSpec(ctx, { feature, branch, owner, prefix }) {
  const { log, paths } = ctx;
  const cfg = specsConfig(ctx);
  const specDir = nodePath.join(paths.root, cfg.root, feature);
  const statusFile = nodePath.join(specDir, cfg.frontmatter_file);

  if (existsSync(statusFile)) {
    let content;
    try { content = readFileSync(statusFile, 'utf8'); } catch { content = ''; }
    const fm = parseFrontmatter(content);
    const invalid = [];

    const fmBranch = String(fm.branch ?? '').trim();
    if (!fmBranch || fmBranch.toLowerCase() === 'master' || fmBranch.toLowerCase() === 'main') {
      invalid.push(`branch="${fmBranch || ''}"`);
    }
    if (isEmptyOrPlaceholder(fm.owner)) invalid.push(`owner="${fm.owner ?? ''}"`);
    if (isEmptyOrPlaceholder(fm.prefix)) invalid.push(`prefix="${fm.prefix ?? ''}"`);

    if (invalid.length) {
      return {
        ok: false,
        message: `Spec "${feature}" existe em ${nodePath.relative(paths.root, specDir).replace(/\\/g, '/')} mas tem metadados corrompidos: ${invalid.join(', ')}`,
        fix_hint: `Corrija o frontmatter de ${cfg.frontmatter_file} ou use --overwrite em docs make spec.`,
      };
    }
    return { ok: true, existed: true, message: `Spec "${feature}" já existe e está íntegra` };
  }

  const specCtx = {
    log,
    paths,
    config: ctx.config,
    args: {
      dryRun: false,
      positional: [feature],
      flags: { owner: owner ?? '', prefix: prefix ?? '', branch: branch ?? '' },
    },
  };
  return docsMakeSpec.run(specCtx);
}

export default {
  name: 'agent-sync-start',
  description: 'Cria uma branch + worktree isolada para um agente trabalhar em paralelo',
  when: ['manual'],
  supports_dry_run: true,

  async run(ctx) {
    const { paths, args, log } = ctx;
    const { dryRun, flags } = args;
    const name = args.positional[0];

    const nameErr = validateName(name);
    if (nameErr) {
      return {
        ok: false,
        message: nameErr,
        fix_hint: 'Uso: prismanage agent sync start <nome> [--base <ref>] [--task "descrição"] [--no-sync]',
      };
    }

    const force = args.flags?.force === true;

    // Gate master-fixo: só criamos worktree a partir do dir principal detached no
    // topo da integration branch. Força o operador a deixar a main livre.
    const detachedGate = requireDetachedMain(ctx, { force });
    if (detachedGate) {
      return detachedGate;
    }

    const cfg = agentConfig(ctx);
    const branch = branchName(ctx, name);
    const wtPath = worktreePath(ctx, name);
    const task = typeof flags.task === 'string' ? flags.task : '';
    const noSync = flags['no-sync'] === true;
    const explicitBase = typeof flags.base === 'string' ? flags.base : null;
    const doInstall = flags.install === true;
    const noEnv = flags['no-env'] === true;
    const noNodeModules = flags['no-node-modules'] === true;
    const feature = typeof flags.feature === 'string' ? flags.feature.trim() : '';
    const specOwner = typeof flags.owner === 'string' ? flags.owner.trim() : '';
    const specPrefix = typeof flags.prefix === 'string' ? flags.prefix.trim() : '';

    if (feature && !/^[a-z0-9-]+$/.test(feature)) {
      return {
        ok: false,
        message: `--feature deve ser kebab-case: "${feature}"`,
        fix_hint: 'Ex.: context-layer, payments-production',
      };
    }

    if (branchExists(ctx, branch)) {
      return {
        ok: false,
        message: `Branch ${branch} já existe.`,
        fix_hint: `Use outro nome, ou veja o estado: prismanage agent check status ${name}`,
      };
    }
    if (existsSync(wtPath)) {
      return { ok: false, message: `Diretório já existe: ${wtPath}`, fix_hint: 'Remova-o ou use outro nome.' };
    }

    if (dryRun) {
      const baseLabel =
        explicitBase ?? (noSync ? cfg.integrationBranch : `origin/${cfg.integrationBranch} (apos git fetch)`);
      return {
        ok: true,
        dry_run: true,
        message: `[dry-run] criaria o agente "${name}"`,
        details: [
          `Branch: ${branch} (a partir de ${baseLabel})`,
          `Worktree: ${wtPath}`,
          task ? `Tarefa: ${task}` : 'Sem descrição de tarefa',
          feature ? `Spec: docs/especificacoes/${feature}/ (${specOwner ? `owner="${specOwner}"` : 'owner padrão'}; ${specPrefix ? `prefix="${specPrefix}"` : 'prefix padrão'}; branch="${branch}")` : null,
          doInstall ? 'pnpm install --prefer-offline (+ prisma generate se schema existir)' : null,
        ].filter(Boolean),
      };
    }

    // Base da worktree: --base explicito vence; senao, com autoSync, faz git fetch
    // e nasce de origin/<branch de integracao> (worktree fresca). --no-sync desliga.
    const base = explicitBase ?? (noSync ? cfg.integrationBranch : freshBaseRef(ctx, cfg.integrationBranch, { cwd: paths.root, log }));

    // git worktree add -b <branch> <path> <base>
    const res = git(['worktree', 'add', '-b', branch, wtPath, base], { cwd: paths.root, allowFail: true });
    if (!res.ok) {
      return {
        ok: false,
        message: `Falha ao criar worktree: ${res.stderr || res.stdout}`,
        fix_hint: `Confira se a base "${base}" existe (git rev-parse ${base}).`,
      };
    }

    registrySet(ctx, name, { base, task, branch, path: wtPath, createdAt: new Date().toISOString() });

    // Acumula detalhes opcionais (.env, node_modules, install, spec) p/ exibir no final.
    const extraDetails = [];

    // ── Spec bootstrap (opcional, via --feature) ───────────────────────────────
    // Cria ou valida a spec no momento do nascimento do agente, eliminando
    // placeholders vazios na origem.
    if (feature) {
      const specResult = await ensureSpec(ctx, {
        feature,
        branch,
        owner: specOwner,
        prefix: specPrefix,
      });
      if (!specResult.ok) {
        // Não removemos a worktree — o chamador decide se quer preservar ou
        // destruir. Retornamos erro claro com instrução.
        return {
          ok: false,
          message: specResult.message,
          fix_hint: specResult.fix_hint,
          details: [
            `Worktree criada em ${wtPath}`,
            `Branch ${branch} criada`,
            'Corrija a spec e reexecute, ou remova a worktree manualmente.',
          ],
        };
      }
      extraDetails.push(`spec: ${specResult.message}`);
    }

    // .agent-owner: marca a posse da worktree com nonce único por sessão.
    // O pre-commit BLOQUEIA commits de qualquer sessão que não possua o nonce
    // em ~/.prismanage/sessions/<nonce>. Arquivo local (não commitado).
    const nonce = generateNonce();
    try {
      const ownerFile = join(wtPath, '.agent-owner');
      writeFileSync(ownerFile, JSON.stringify({ name, task, branch, nonce, createdAt: new Date().toISOString() }, null, 2), 'utf-8');
      // Exclui do tracking via o exclude local da worktree.
      // git rev-parse --git-path info/exclude na própria worktree retorna o
      // caminho correto independente da topologia (.git dir vs arquivo).
      // Cria info/ se não existir; operação idempotente.
      // --git-path pode retornar caminho ABSOLUTO (comum no Windows/worktrees);
      // join(wtPath, absoluto) gerava caminho inválido e o erro morria mudo
      // (bug pego em verificação de campo pós-v0.4.0, issue #3).
      const rawGitPath = git(['rev-parse', '--git-path', 'info/exclude'], { cwd: wtPath, allowFail: true });
      const trimmed = rawGitPath.ok ? rawGitPath.stdout.trim() : '';
      const excludeFile = trimmed
        ? (isAbsolute(trimmed) ? trimmed : join(wtPath, trimmed))
        : join(paths.root, '.git', 'worktrees', name, 'info', 'exclude');
      const excludeEntry = '\n# worktree owner marker (local, nao commitar)\n.agent-owner\n';
      let excludeNote;
      try {
        const excludeDir = dirname(excludeFile);
        if (!existsSync(excludeDir)) mkdirSync(excludeDir, { recursive: true });
        const existing = existsSync(excludeFile) ? readFileSync(excludeFile, 'utf-8') : '';
        if (!existing.includes('.agent-owner')) writeFileSync(excludeFile, existing + excludeEntry, 'utf-8');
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
      const rootEnv = join(paths.root, '.env');
      const wtEnv = join(wtPath, '.env');
      if (existsSync(rootEnv) && !existsSync(wtEnv)) {
        try {
          copyFileSync(rootEnv, wtEnv);
          extraDetails.push('.env copiado da raiz para a worktree');
        } catch (err) {
          log.warn(`aviso: falha ao copiar .env (${err.message})`);
          extraDetails.push(`AVISO: .env não copiado (${err.message})`);
        }
      }
    }

    // ── Link de node_modules (best-effort, default ativo; --no-node-modules desliga) ──
    // Worktree nasce sem node_modules (gitignored) → tsc -b/vitest/pre-commit
    // falham. Junction (Windows) / symlink de dir (Unix) apontando pro
    // node_modules do dir principal: alternativa LEVE ao --install (pnpm completo).
    // Pulado quando --install (que cria node_modules real na worktree).
    if (!noNodeModules && !doInstall) {
      const nm = provisionNodeModules(paths.root, wtPath);
      if (nm.linked.length) {
        extraDetails.push(`node_modules linkado (junction/symlink): ${nm.linked.map((d) => d || '(raiz)').join(', ')}`);
      }
      for (const f of nm.failed) {
        log.warn(`aviso: link de node_modules "${f.rel || '(raiz)'}" falhou (${f.error})`);
        extraDetails.push(`AVISO: node_modules "${f.rel || '(raiz)'}" não linkado (${f.error})`);
      }
    }

    // ── --install: pnpm install + prisma generate ─────────────────────────────
    if (doInstall) {
      const installDetails = await runInstall({ wtPath, repoRoot: paths.root, log });
      extraDetails.push(...installDetails);
    }

    return {
      ok: true,
      message: `Agente "${name}" criado — branch ${branch}`,
      details: [
        `Worktree: ${wtPath}`,
        `Branch: ${branch} (base ${base})`,
        task ? `Tarefa: ${task}` : null,
        ...extraDetails,
        'Próximo: abra uma aba do Claude Code com cwd nessa worktree e trabalhe isolado.',
        'Acompanhe colisões com os outros agentes: prismanage agent check status --json',
      ].filter(Boolean),
      agent: { name, branch, path: wtPath, base, task },
    };
  },
};
