/**
 * agent/sync/start.mjs — Cria um agente: branch + worktree isolada.
 *
 * Comando: senescal agent sync start <nome> [--base <ref>] [--task "descrição"]
 *          [--install] [--no-env] [--feature <slug>] [--owner "..."] [--prefix ...]
 *
 * Cada agente trabalha numa worktree própria (worktrees/<nome>) na branch
 * agent/<nome>, sem atropelar o working dir principal nem outros agentes.
 *
 * --feature : scaffolda/valida a spec em docs/especificacoes/<slug>/ no momento
 *             da criação da worktree. Aborta se a spec existir com metadados
 *             corrompidos (branch=master/main, owner="", prefix="").
 * --owner   : dono da spec (usado com --feature; OBRIGATÓRIO se a spec é nova).
 * --prefix  : prefixo EARS da spec (usado com --feature; OBRIGATÓRIO se a spec é nova).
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
export function parseFrontmatter(text) {
  const data = {};
  const m = text.match(/^---\r?\n([\s\S]*?)\r?\n---/);
  if (!m) return data;
  for (const line of m[1].split(/\r?\n/)) {
    const kv = line.match(/^(\S[^:]*?)\s*:\s*(.+)$/);
    if (!kv) continue;
    data[kv[1].trim()] = parseYamlScalar(kv[2]);
  }
  return data;
}

/**
 * Valor escalar YAML simples: entre aspas, o `#` é LITERAL (só o comentário
 * DEPOIS das aspas fecha o valor); sem aspas, ` #...` encerra o valor.
 * O strip ingênuo `/\s+#.*$/` cortava `owner: " # Silva"` para `"` (→ vazio).
 */
function parseYamlScalar(raw) {
  const v = String(raw ?? '').trim();
  if (v.startsWith('"') || v.startsWith("'")) {
    const end = v.indexOf(v[0], 1);
    return end > 0 ? v.slice(1, end) : v.slice(1);
  }
  return v.replace(/\s+#.*$/, '').trim().replace(/^["']|["']$/g, '');
}

function isEmptyOrPlaceholder(val) {
  if (val === undefined || val === null) return true;
  const s = String(val).trim();
  if (s === '' || s === 'null' || s === 'undefined' || s === '""' || s === "''") return true;
  return /^(\{|\[)?\s*(TODO|FIXME|XXX|tbd|n\/a)\s*(\}|\])?$/i.test(s);
}

/**
 * Valida a spec em `root` (dir principal ou worktree recém-provisionada).
 * Distingue ausente / ilegível / corrompida — erro de LEITURA não vira
 * "metadados corrompidos" (antes, content='' mascarava o EISDIR/EACCES).
 */
function validateSpecAt(root, feature, cfg) {
  const specDir = nodePath.join(root, cfg.root, feature);
  const statusFile = nodePath.join(specDir, cfg.frontmatter_file);
  if (!existsSync(statusFile)) return { exists: false, specDir, statusFile };

  const rel = nodePath.relative(root, specDir).replace(/\\/g, '/');
  let content;
  try {
    content = readFileSync(statusFile, 'utf8');
  } catch (err) {
    return {
      exists: true, ok: false, unreadable: true, specDir, statusFile,
      message: `Spec "${feature}" existe em ${rel} mas não foi possível ler ${cfg.frontmatter_file} (${err.code ?? err.message})`,
      fix_hint: `Confira o arquivo ${statusFile} (permissões/existência) e tente de novo.`,
    };
  }

  const fm = parseFrontmatter(content);
  const invalid = [];
  const fmBranch = String(fm.branch ?? '').trim();
  if (!fmBranch || isEmptyOrPlaceholder(fmBranch)
    || fmBranch.toLowerCase() === 'master' || fmBranch.toLowerCase() === 'main') {
    invalid.push(`branch="${fmBranch || ''}"`);
  }
  if (isEmptyOrPlaceholder(fm.owner)) invalid.push(`owner="${fm.owner ?? ''}"`);
  if (isEmptyOrPlaceholder(fm.prefix)) invalid.push(`prefix="${fm.prefix ?? ''}"`);

  if (invalid.length) {
    return {
      exists: true, ok: false, specDir, statusFile,
      message: `Spec "${feature}" existe em ${rel} mas tem metadados corrompidos: ${invalid.join(', ')}`,
      fix_hint: `Corrija o frontmatter de ${cfg.frontmatter_file} ou use --overwrite em docs make spec.`,
    };
  }
  return { exists: true, ok: true, fm, specDir, statusFile };
}

/** Flags de metadado que faltam para scaffoldar spec nova sem nascer corrompida. */
function missingSpecFlags({ owner, prefix, branch }, { requireBranch = true } = {}) {
  const missing = [];
  if (isEmptyOrPlaceholder(owner)) missing.push('--owner');
  if (isEmptyOrPlaceholder(prefix)) missing.push('--prefix');
  if (requireBranch && isEmptyOrPlaceholder(branch)) missing.push('--branch (interna)');
  return missing;
}

function missingSpecFlagsResult(feature, missing) {
  return {
    ok: false,
    message: `Spec nova "${feature}" exige ${missing.join(' e ')} — sem isso o scaffold nasceria com metadados corrompidos (owner/prefix vazios).`,
    fix_hint: 'Use --owner "..." --prefix <PREFIXO> junto de --feature (ex.: --owner "Ana" --prefix BE).',
  };
}

/**
 * Pré-checagem ANTES de provisionar (e no dry-run): lê a spec no root invocante.
 * Spec existente corrompida/ilegível, ou spec nova sem --owner/--prefix,
 * aborta aqui — sem criar worktree/branch órfãs. É best-effort quando o root
 * invocante diverge da base da worktree; a validação autoritativa roda depois,
 * dentro da worktree (ensureSpec com root=wtPath).
 */
function precheckSpec(ctx, { feature, owner, prefix }) {
  const cfg = specsConfig(ctx);
  const v = validateSpecAt(ctx.paths.root, feature, cfg);
  if (v.exists) {
    return v.ok ? null : { ok: false, message: v.message, fix_hint: v.fix_hint };
  }
  const missing = missingSpecFlags({ owner, prefix }, { requireBranch: false });
  return missing.length ? missingSpecFlagsResult(feature, missing) : null;
}

/**
 * Garante que a spec da feature exista e tenha metadados válidos EM `root`
 * (a worktree recém-provisionada — scaffold cai na branch agent/<nome>, nunca
 * no dir principal). Spec nova sem owner/prefix/branch aborta; scaffold bem
 * sucedido é REVALIDADO (template que gere vazio não passa em silêncio).
 */
async function ensureSpec(ctx, { feature, branch, owner, prefix, root }) {
  const { log } = ctx;
  const cfg = specsConfig(ctx);
  const baseRoot = root ?? ctx.paths.root;

  const v = validateSpecAt(baseRoot, feature, cfg);
  if (v.exists) {
    if (v.ok) return { ok: true, existed: true, message: `Spec "${feature}" já existe e está íntegra` };
    return { ok: false, message: v.message, fix_hint: v.fix_hint };
  }

  const missing = missingSpecFlags({ owner, prefix, branch });
  if (missing.length) return missingSpecFlagsResult(feature, missing);

  // Contrato com docs/make/spec.mjs: positional[0]=feature; flags owner/prefix/
  // branch (title ausente → slugToTitle). paths.root=baseRoot → escreve na worktree.
  const specCtx = {
    log,
    paths: { ...ctx.paths, root: baseRoot },
    config: ctx.config,
    args: {
      dryRun: false,
      positional: [feature],
      flags: { owner: owner ?? '', prefix: prefix ?? '', branch: branch ?? '' },
    },
  };
  const scaffold = await docsMakeSpec.run(specCtx);
  if (!scaffold.ok) return scaffold;

  const reval = validateSpecAt(baseRoot, feature, cfg);
  if (!reval.exists) {
    return {
      ok: false,
      message: `Scaffold da spec "${feature}" reportou sucesso mas ${cfg.frontmatter_file} não existe em ${baseRoot}`,
      fix_hint: 'Verifique docs/make/spec e os templates em templates/specs/.',
    };
  }
  if (!reval.ok) {
    return {
      ok: false,
      message: `Spec recém-scaffoldada "${feature}" nasceu com metadados corrompidos: ${reval.message}`,
      fix_hint: reval.fix_hint,
    };
  }
  return { ...scaffold, ok: true, existed: false };
}

export default {
  name: 'agent-sync-start',
  description: 'Cria uma branch + worktree isolada para um agente trabalhar em paralelo',
  when: ['manual'],
  supports_dry_run: true,

  async run(ctx) {
    const args = ctx.args ?? {};
    const flags = args.flags ?? {};
    const positional = Array.isArray(args.positional) ? args.positional : [];
    const dryRun = args.dryRun === true;
    const rawName = positional[0];

    const nameErr = validateName(rawName);
    if (nameErr) {
      return {
        ok: false,
        message: nameErr,
        fix_hint: 'Uso: senescal agent sync start <nome> [--base <ref>] [--task "descrição"] [--no-sync]',
      };
    }

    // Canonicaliza um nome puramente numérico ("42" → "issue-42") ANTES de derivar
    // branch/wtPath/registry — mantém os três consistentes e faz a branch casar com
    // parseIssueNumberFromBranch (github sync pr). Ver canonicalAgentName.
    const name = canonicalAgentName(rawName);

    const force = flags.force === true;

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

    if (feature && !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(feature)) {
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
        fix_hint: `Use outro nome, ou veja o estado: senescal agent check status ${name}`,
      };
    }
    if (existsSync(wtPath)) {
      return { ok: false, message: `Diretório já existe: ${wtPath}`, fix_hint: 'Remova-o ou use outro nome.' };
    }

    // Spec: valida ANTES de provisionar (vale p/ dry-run também — dry-run verde
    // não pode esconder spec corrompida que o run real abortaria).
    const specCfg = specsConfig(ctx);
    if (feature) {
      const pre = precheckSpec(ctx, { feature, owner: specOwner, prefix: specPrefix });
      if (pre) return pre;
    }

    if (dryRun) {
      const baseLabel =
        explicitBase ?? (noSync ? cfg.integrationBranch : `origin/${cfg.integrationBranch} (apos git fetch)`);
      const specExistsNow = feature
        ? validateSpecAt(ctx.paths.root, feature, specCfg).exists
        : false;
      return {
        ok: true,
        dry_run: true,
        message: `[dry-run] criaria o agente "${name}"`,
        details: [
          `Branch: ${branch} (a partir de ${baseLabel})`,
          `Worktree: ${wtPath}`,
          task ? `Tarefa: ${task}` : 'Sem descrição de tarefa',
          feature
            ? (specExistsNow
              ? `Spec: ${specCfg.root}/${feature}/ (existente — será validada na worktree)`
              : `Spec: ${specCfg.root}/${feature}/ (owner="${specOwner}"; prefix="${specPrefix}"; branch="${branch}" — scaffold na worktree)`)
            : null,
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
    // Validação autoritativa DENTRO da worktree recém-provisionada (root=wtPath):
    // a spec que vale é a da base da branch agent/<nome>, não a do dir principal.
    // A pré-checagem (precheckSpec) já abortou os casos detectáveis antes da
    // criação; se ainda assim falhar aqui (divergência main×base), a worktree
    // fica órfã e a saída aponta o caminho suportado de remoção.
    if (feature) {
      const specResult = await ensureSpec(ctx, {
        feature,
        branch,
        owner: specOwner,
        prefix: specPrefix,
        root: wtPath,
      });
      if (!specResult.ok) {
        // Não removemos a worktree — o chamador decide se quer preservar ou
        // destruir, SEMPRE via `agent sync remove` (remove o junction de
        // node_modules antes; rm manual apaga o node_modules do dir principal).
        return {
          ok: false,
          message: specResult.message,
          fix_hint: specResult.fix_hint,
          details: [
            `Worktree criada em ${wtPath}`,
            `Branch ${branch} criada`,
            `Remova a worktree órfã com: senescal agent sync remove ${name}`,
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
        'Acompanhe colisões com os outros agentes: senescal agent check status --json',
      ].filter(Boolean),
      agent: { name, branch, path: wtPath, base, task },
    };
  },
};
