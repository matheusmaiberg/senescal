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

import { existsSync, readFileSync } from 'node:fs';
import nodePath from 'node:path';
import {
  agentConfig,
  validateName,
  canonicalAgentName,
  branchName,
  worktreePath,
  branchExists,
  requireDetachedMain,
} from '../lib/worktree.mjs';
import { specsConfig } from '#lib/specs';
import docsMakeSpec from '../../docs/make/spec.mjs';
import { provisionWorktree } from '../lib/provision.mjs';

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
    const { args } = ctx;
    const { dryRun, flags } = args;
    const rawName = args.positional[0];

    const nameErr = validateName(rawName);
    if (nameErr) {
      return {
        ok: false,
        message: nameErr,
        fix_hint: 'Uso: prismanage agent sync start <nome> [--base <ref>] [--task "descrição"] [--no-sync]',
      };
    }

    // Canonicaliza um nome puramente numérico ("42" → "issue-42") ANTES de derivar
    // branch/wtPath/registry — mantém os três consistentes e faz a branch casar com
    // parseIssueNumberFromBranch (github sync pr). Ver canonicalAgentName.
    const name = canonicalAgentName(rawName);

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
          name !== rawName ? `Nome numérico "${rawName}" normalizado para "${name}" (compatível com github sync pr)` : null,
        ].filter(Boolean),
      };
    }

    // ── Provisionamento da worktree (extraído para provision.mjs, D-06) ───────
    // Cria worktree + branch, registra, .agent-owner, .env, node_modules link, install.
    const provisionResult = await provisionWorktree(ctx, {
      name,
      branch,
      wtPath,
      base: explicitBase,
      task,
      noSync,
      noEnv,
      noNodeModules,
      install: doInstall,
    });

    if (!provisionResult.ok) {
      return {
        ok: false,
        message: provisionResult.message,
        fix_hint: provisionResult.fix_hint,
      };
    }

    const { base } = provisionResult;
    const extraDetails = [...provisionResult.details];

    // ── Spec bootstrap (opcional, via --feature) ───────────────────────────────
    // Cria ou valida a spec no momento do nascimento do agente, eliminando
    // placeholders vazios na origem. MOVIDO para DEPOIS do provisionamento
    // porque a spec pode depender de .env/node_modules; se um teste provar o
    // contrário, este código deve ser revisado (issue #164, pergunta bloqueante).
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

    return {
      ok: true,
      message: `Agente "${name}" criado — branch ${branch}`,
      details: [
        `Worktree: ${wtPath}`,
        `Branch: ${branch} (base ${base})`,
        task ? `Tarefa: ${task}` : null,
        ...extraDetails,
        name !== rawName ? `Nome normalizado: "${rawName}" → "${name}" (branch ${branch} casa com parseIssueNumberFromBranch)` : null,
        'Próximo: abra uma aba do Claude Code com cwd nessa worktree e trabalhe isolado.',
        'Acompanhe colisões com os outros agentes: prismanage agent check status --json',
      ].filter(Boolean),
      agent: { name, branch, path: wtPath, base, task },
    };
  },
};
