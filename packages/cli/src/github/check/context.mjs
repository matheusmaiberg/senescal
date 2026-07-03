/**
 * github/check/context.mjs — Contexto da sessão de trabalho
 *
 * Comando: prismanage github check context
 *          prismanage github check context --agent-format
 *
 * Agrega em uma chamada:
 *   - Branch atual
 *   - PR aberto (número, título, draft/open, URL)
 *   - Task(s) In Progress no board
 *   - Resumo de reviews pendentes
 *   - Idade do build em dist/
 *   - Todos os milestones do repositório (ativo destacado)
 *   - Ambiente de runtime/infra (Node, pnpm, Wrangler, Cloudflare, Coolify,
 *     PocketBase, GitHub, env local)
 *
 * Com --agent-format: retorna texto plano pronto para injetar no prompt de
 * um subagente (REPO, WORKDIR, MILESTONE_ATIVO, MILESTONES, MILESTONE_DOC,
 * ISSUES_ABERTAS, BRANCH_ATUAL, PR_ABERTO, NODE, PNPM, SCRIPTS, WRANGLER,
 * CLOUDFLARE, COOLIFY, POCKETBASE, GITHUB, ENVS). Sem formatação ANSI, sem JSON.
 *
 * Usar no início de cada sessão para ter contexto completo sem
 * precisar rodar 4 comandos separados.
 *
 * Read-only — não modifica nada.
 */

import fsSync from 'node:fs';
import nodePath from 'node:path';
import { requireToken, listProjectItemsAsync } from '../lib/github.mjs';
import { REPO_OWNER, REPO_NAME } from '../lib/config.mjs';
import { getCurrentBranch, ghCliAsync } from '../lib/sh.mjs';
import { getActiveMilestone, getActiveMilestoneDocPath, listMilestones, listMilestonesAsync, resolveMilestoneDocPath, milestoneSlug } from '../lib/milestones.mjs';
import { runAsync } from '../../lib/run.mjs';
import { findWranglerConfig, findWranglerBinary, wranglerArgs } from '../../lib/wrangler.mjs';
import cloudflareCheck from '../../setup/check/cloudflare.mjs';
import coolifyCheck from '../../setup/check/coolify.mjs';
import pocketbaseCheck from '../../setup/check/pocketbase.mjs';
import githubCheck from '../../setup/check/github.mjs';
import envCheck from '../../setup/check/env.mjs';

/**
 * Retorna o caminho relativo docs/milestones/<arquivo>.md para o milestone ativo.
 * Resolve via regras unificadas em lib/milestones.mjs.
 */
function milestoneDocPath(title, repoRoot) {
  const abs = resolveMilestoneDocPath(title, repoRoot);
  if (!abs) return `docs/milestones/${milestoneSlug(title)}.md`;
  return nodePath.relative(repoRoot, abs).replace(/\\/g, '/');
}

function buildAge(distDir) {
  try {
    const indexHtml = nodePath.join(distDir, 'index.html');
    const stat = fsSync.statSync(indexHtml);
    const ageMins = Math.round((Date.now() - stat.mtimeMs) / 60000);
    if (ageMins < 60) return `${ageMins}min atrás`;
    const ageH = Math.round(ageMins / 60);
    if (ageH < 24) return `${ageH}h atrás`;
    return `${Math.round(ageH / 24)}d atrás`;
  } catch {
    return null;
  }
}

const STATE_ICON = {
  APPROVED: '✓',
  CHANGES_REQUESTED: '✗',
  COMMENTED: '·',
  DISMISSED: null,
  PENDING: null,
};

/**
 * Formata um milestone para exibição no contexto.
 * @param {{ number: number, title: string, state: string, open_issues: number, closed_issues: number, due_on: string|null }} m
 * @param {boolean} isActive
 * @returns {string}
 */
export function formatMilestone(m, isActive) {
  const open = m.open_issues ?? 0;
  const closed = m.closed_issues ?? 0;
  const total = open + closed;
  const pct = total > 0 ? Math.round((closed / total) * 100) : 0;
  const progress = total > 0 ? `${closed}/${total} (${pct}%)` : 'sem issues';
  const stateTag = m.state !== 'open' ? ` [${m.state}]` : ' (open)';
  const due = m.due_on ? ` — vence em ${m.due_on.slice(0, 10)}` : '';
  const marker = isActive ? '→ ' : '  ';
  return `${marker}#${m.number} "${m.title}"${stateTag} — ${progress}${due}`;
}

/**
 * Retorna um resumo da lista de milestones (total, abertos, fechados).
 * @param {Array<{ state: string }>} [all]
 * @returns {string}
 */
function milestonesSummary(all) {
  try {
    if (!all || all.length === 0) return 'indisponível';
    const open = all.filter(m => m.state === 'open').length;
    const closed = all.filter(m => m.state === 'closed').length;
    return `${all.length} total (${open} open, ${closed} closed)`;
  } catch {
    return 'indisponível';
  }
}

// ── Ambiente ─────────────────────────────────────────────────────────────────

const ENV_CHECK_TIMEOUT_MS = 10_000;

const EXPECTED_ENVS = [
  'CLOUDFLARE_API_TOKEN',
  'CLOUDFLARE_ACCOUNT_ID',
  'COOLIFY_API_TOKEN',
  'COOLIFY_BASE_URL',
  'PB_URL',
  'DATABASE_URL',
];

function withTimeout(promise, ms) {
  return Promise.race([
    promise,
    new Promise((_, reject) => {
      const t = setTimeout(() => reject(new Error('timeout')), ms);
      t.unref?.();
    }),
  ]);
}

async function gatherRuntime() {
  const node = process.version;
  let pnpm = null;
  try {
    const res = await runAsync('pnpm', ['--version'], { timeout: ENV_CHECK_TIMEOUT_MS });
    if (res.ok) pnpm = res.stdout.trim();
  } catch { /* best-effort */ }
  return { node, pnpm };
}

function gatherPackageJson(paths) {
  const pkgPath = nodePath.join(paths.root, 'package.json');
  try {
    const raw = fsSync.readFileSync(pkgPath, 'utf-8');
    const pkg = JSON.parse(raw);
    return { exists: true, scripts: Object.keys(pkg.scripts ?? {}) };
  } catch {
    return { exists: false, scripts: [] };
  }
}

async function gatherWrangler(paths) {
  const found = findWranglerConfig(paths);
  if (!found) {
    return {
      configFound: false,
      configPath: null,
      authenticated: false,
      accountId: null,
      environments: [],
      binaryFound: false,
    };
  }

  const config = found.config;
  const configPath = nodePath.relative(paths.root, found.path).replace(/\\/g, '/');
  const environments = Object.keys(config.env ?? {}).map((name) => {
    const vars = Object.keys(config.env[name]?.vars ?? {});
    return { name, hasCoolifyApiToken: vars.includes('COOLIFY_API_TOKEN') };
  });

  const wrangler = findWranglerBinary(paths.root);
  if (!wrangler) {
    return {
      configFound: true,
      configPath,
      authenticated: false,
      accountId: null,
      environments,
      binaryFound: false,
    };
  }

  let authenticated = false;
  let accountId = null;
  try {
    const res = await runAsync(
      wrangler.program,
      wranglerArgs(['whoami'], wrangler.hasPrefix),
      { cwd: paths.root, timeout: ENV_CHECK_TIMEOUT_MS },
    );
    authenticated = res.ok;
    if (res.ok) {
      const m = res.stdout.match(/([a-f0-9]{32})/i);
      accountId = m?.[1] ?? null;
    }
  } catch { /* best-effort */ }

  return {
    configFound: true,
    configPath,
    authenticated,
    accountId,
    environments,
    binaryFound: true,
  };
}

async function runPluginCheck(plugin, ctx, ms = ENV_CHECK_TIMEOUT_MS) {
  try {
    const result = await withTimeout(plugin.run(ctx), ms);
    const ok = result?.ok === true;
    const message = result?.message ?? 'indisponível';
    const details = result?.details ?? [];
    const firstProblem = details.find((d) => typeof d === 'string' && d.startsWith('✗'))?.replace(/^✗\s*/, '');
    return { status: ok ? 'ok' : 'pending', message: ok ? message : (firstProblem || message) };
  } catch (err) {
    return { status: 'unavailable', message: err.message === 'timeout' ? 'timeout' : 'indisponível' };
  }
}

async function gatherEnvironment(ctx) {
  const [runtime, packageJson, wrangler, cloudflare, coolify, pocketbase, github, env] = await Promise.allSettled([
    withTimeout(gatherRuntime(), ENV_CHECK_TIMEOUT_MS),
    withTimeout(gatherPackageJson(ctx.paths), ENV_CHECK_TIMEOUT_MS),
    withTimeout(gatherWrangler(ctx.paths), ENV_CHECK_TIMEOUT_MS),
    runPluginCheck(cloudflareCheck, ctx),
    runPluginCheck(coolifyCheck, ctx),
    runPluginCheck(pocketbaseCheck, ctx),
    runPluginCheck(githubCheck, ctx),
    runPluginCheck(envCheck, ctx),
  ]);

  return {
    runtime: runtime.status === 'fulfilled'
      ? runtime.value
      : { node: process.version, pnpm: null, error: 'indisponível' },
    packageJson: packageJson.status === 'fulfilled'
      ? packageJson.value
      : { exists: false, scripts: [] },
    wrangler: wrangler.status === 'fulfilled'
      ? wrangler.value
      : { configFound: false, authenticated: false, accountId: null, environments: [] },
    cloudflare: cloudflare.status === 'fulfilled'
      ? cloudflare.value
      : { status: 'unavailable', message: 'indisponível' },
    coolify: coolify.status === 'fulfilled'
      ? coolify.value
      : { status: 'unavailable', message: 'indisponível' },
    pocketbase: pocketbase.status === 'fulfilled'
      ? pocketbase.value
      : { status: 'unavailable', message: 'indisponível' },
    github: github.status === 'fulfilled'
      ? github.value
      : { status: 'unavailable', message: 'indisponível' },
    env: env.status === 'fulfilled'
      ? env.value
      : { status: 'unavailable', message: 'indisponível' },
  };
}

function formatEnvironmentForHuman(env) {
  const lines = [];
  lines.push('Ambiente:');

  const runtimeParts = [`Node: ${env.runtime.node}`];
  if (env.runtime.pnpm) runtimeParts.push(`pnpm: ${env.runtime.pnpm}`);
  else runtimeParts.push('pnpm: não detectado');
  lines.push(`  ${runtimeParts.join(' · ')}`);

  if (env.packageJson.exists) {
    lines.push(`  Scripts: ${env.packageJson.scripts.length ? env.packageJson.scripts.join(', ') : 'nenhum'}`);
  } else {
    lines.push('  Scripts: ⚠ package.json não encontrado');
  }

  if (env.wrangler.configFound) {
    const authLabel = env.wrangler.authenticated
      ? (env.wrangler.accountId ? `autenticado (account ${env.wrangler.accountId})` : 'autenticado')
      : 'não autenticado';
    lines.push(`  Wrangler: ${authLabel}`);
    if (env.wrangler.environments.length) {
      for (const e of env.wrangler.environments) {
        const tokenStatus = e.hasCoolifyApiToken
          ? 'OK (COOLIFY_API_TOKEN declarado)'
          : '⚠ COOLIFY_API_TOKEN ausente';
        lines.push(`    ${e.name}: ${tokenStatus}`);
      }
    } else {
      lines.push('    (nenhum environment configurado)');
    }
  } else {
    lines.push('  Wrangler: ⚠ wrangler.jsonc/wrangler.toml não encontrado na raiz');
  }

  lines.push(`  Cloudflare: ${env.cloudflare.status === 'ok' ? '✓' : '⚠'} ${env.cloudflare.message}`);
  lines.push(`  Coolify: ${env.coolify.status === 'ok' ? '✓' : '⚠'} ${env.coolify.message}`);
  lines.push(`  PocketBase: ${env.pocketbase.status === 'ok' ? '✓' : '⚠'} ${env.pocketbase.message}`);
  lines.push(`  GitHub: ${env.github.status === 'ok' ? '✓' : '⚠'} ${env.github.message}`);

  const missingEnvs = EXPECTED_ENVS.filter((k) => !process.env[k]);
  if (missingEnvs.length === 0) {
    lines.push('  Env local: ✓ todas as variáveis esperadas presentes');
  } else {
    const plural = missingEnvs.length > 1 ? 's' : '';
    lines.push(`  Env local: ⚠ ${missingEnvs.join(', ')} ausente${plural}`);
  }

  return lines;
}

function formatEnvironmentForAgent(env) {
  const lines = [];
  lines.push(`NODE: ${env.runtime.node}`);
  lines.push(`PNPM: ${env.runtime.pnpm ?? 'nao-detectado'}`);
  lines.push(`SCRIPTS: ${env.packageJson.exists ? env.packageJson.scripts.join(', ') : 'nao-encontrado'}`);

  let wranglerStatus = 'nao-configurado';
  if (env.wrangler.configFound) {
    wranglerStatus = env.wrangler.authenticated ? 'autenticado' : 'nao-autenticado';
  }
  lines.push(`WRANGLER: ${wranglerStatus}`);

  lines.push(`CLOUDFLARE: ${env.cloudflare.status}`);
  lines.push(`COOLIFY: ${env.coolify.status}`);
  lines.push(`POCKETBASE: ${env.pocketbase.status}`);
  lines.push(`GITHUB: ${env.github.status}`);

  const missingEnvs = EXPECTED_ENVS.filter((k) => !process.env[k]);
  lines.push(missingEnvs.length === 0 ? 'ENVS: OK' : `ENVS: faltando: ${missingEnvs.join(', ')}`);

  return lines;
}

export default {
  name: 'github-check-context',
  description: 'Contexto da sessão: branch, PR, board task, reviews pendentes, build age e ambiente',
  severity: 'warn',
  when: ['manual'],
  supports_dry_run: false, // read-only — dry-run não se aplica

  async run({ log, paths, args, config }) {
    const auth = requireToken();
    if (!auth.ok) {
      return { ok: false, message: auth.error, fix_hint: 'Execute: gh auth login' };
    }

    const agentFormat = args?.flags?.['agent-format'] === true || args?.flags?.['for-agent'] === true;

    const branch = getCurrentBranch(paths.root);
    const distDir = nodePath.join(paths.root, 'app', 'dist');

    log.info('Carregando contexto...');

    // ── 1. PR aberto, board, milestones, CI e ambiente (paralelo) ─────────────

    const repo = `${REPO_OWNER}/${REPO_NAME}`;

    const [prResult, boardResult, milestonesResult, ciRunsResult, envResult] = await Promise.allSettled([
      (async () => {
        const prs = JSON.parse(
          await ghCliAsync(['pr', 'list', '--head', branch, '--state', 'open', '--json', 'number,url,title,isDraft,reviewDecision'])
        );
        return prs[0] ?? null;
      })(),
      // listProjectItemsAsync usa getProjectIdAsync internamente — não bloqueia o event loop
      listProjectItemsAsync(),
      // listMilestonesAsync — variante async para overlap real com os outros spawns
      listMilestonesAsync({ state: 'all' }),
      (async () => {
        const runs = JSON.parse(
          await ghCliAsync(['run', 'list', '--repo', repo, '--limit', '30', '--json', 'databaseId,conclusion,name,headBranch,url'], { timeout: 15000 })
        );
        return runs.filter(r => r.conclusion === 'failure').slice(0, 3);
      })(),
      gatherEnvironment({ paths, args, config }),
    ]);

    const pr = prResult.status === 'fulfilled' ? prResult.value : null;
    const allBoardItems = boardResult.status === 'fulfilled' ? boardResult.value : [];
    const allMilestones = milestonesResult.status === 'fulfilled' ? milestonesResult.value : [];
    const failedRuns = ciRunsResult.status === 'fulfilled' ? ciRunsResult.value : [];
    const env = envResult.status === 'fulfilled'
      ? envResult.value
      : { runtime: { node: process.version, pnpm: null }, packageJson: { exists: false, scripts: [] }, wrangler: { configFound: false }, cloudflare: { status: 'unavailable', message: 'indisponível' }, coolify: { status: 'unavailable', message: 'indisponível' }, pocketbase: { status: 'unavailable', message: 'indisponível' }, github: { status: 'unavailable', message: 'indisponível' }, env: { status: 'unavailable', message: 'indisponível' } };

    // ── --agent-format: output estruturado para injeção em prompt de subagente ──
    // Retorna texto plano key: value e encerra — sem as etapas pesadas (board, CI).

    if (agentFormat) {
      const workdir = paths.root;

      let milestoneActive = 'nenhum';
      let milestoneDoc = 'nenhum';
      let issuesAbertas = 'nenhuma';

      const activeMilestone = getActiveMilestone();
      const activeMilestoneDoc = getActiveMilestoneDocPath(paths.root);
      if (activeMilestone) {
        const m = allMilestones.find(x => x.number === activeMilestone.number);
        let stateTag = ' (open)';
        let progress = '';
        if (m) {
          const open   = m.open_issues   ?? 0;
          const closed = m.closed_issues ?? 0;
          const total  = open + closed;
          stateTag  = m.state !== 'open' ? ` [${m.state}]` : ' (open)';
          progress  = total > 0 ? ` — ${closed}/${total}` : ' — 0/0';
        }
        milestoneActive = `#${activeMilestone.number} "${activeMilestone.title}"${stateTag}${progress}`;
        milestoneDoc = activeMilestoneDoc?.docPath ?? 'nenhum';

        // Listar issues abertas do milestone via REST (best-effort)
        try {
          const issuesRaw = await ghCliAsync([
            'api',
            `repos/${repo}/issues`,
            '-X', 'GET',
            '-f', `milestone=${activeMilestone.number}`,
            '-f', 'state=open',
            '-f', 'per_page=100',
          ]);
          const issues = JSON.parse(issuesRaw);
          const numbers = issues.filter(i => !i.pull_request).map(i => i.number);
          issuesAbertas = numbers.length > 0 ? numbers.join(',') : 'nenhuma';
        } catch { /* best-effort */ }
      }

      const prValue = pr ? `#${pr.number}` : 'nenhum';

      const lines = [
        `REPO: ${repo}`,
        `WORKDIR: ${workdir}`,
        `MILESTONE_ATIVO: ${milestoneActive}`,
        `MILESTONES: ${milestonesSummary(allMilestones)}`,
        `MILESTONE_DOC: ${milestoneDoc}`,
        `ISSUES_ABERTAS: ${issuesAbertas}`,
        `BRANCH_ATUAL: ${branch}`,
        `PR_ABERTO: ${prValue}`,
        ...formatEnvironmentForAgent(env),
      ];

      process.stdout.write(lines.join('\n') + '\n');

      return {
        ok: true,
        message: 'agent-format emitido',
        details: [],
      };
    }

    // ── 2. Board tasks In Progress ────────────────────────────────────────────

    let inProgress = [];
    try {
      inProgress = allBoardItems.filter(i => i.status === 'In Progress');

      // Tenta associar task à branch pelo número da issue no nome da branch.
      // Padrao do projeto: <prefix>/issue-<numero>[-descricao]
      const branchNumMatch = branch.match(/[/-]issue-(\d+)(?:[-_]|$)/i);
      if (branchNumMatch) {
        const n = branchNumMatch[1];
        const linked = inProgress.filter(i => String(i.number) === n);
        if (linked.length) inProgress = linked; // prioriza task vinculada
      }
    } catch { /* best-effort */ }

    // ── 3. Reviews + 5. Jobs de CI em paralelo ────────────────────────────────

    let reviewCount = 0;
    let hasChangesRequested = false;
    let ciErrors = [];

    await Promise.all([
      // Reviews (só se houver PR)
      (async () => {
        if (!pr) return;
        try {
          const data = JSON.parse(await ghCliAsync(['pr', 'view', String(pr.number), '--json', 'reviews,comments']));
          const reviews = (data.reviews ?? []).filter(r => STATE_ICON[r.state] != null && r.body?.trim());
          const comments = (data.comments ?? []).filter(c => c.body?.trim());
          reviewCount = reviews.length + comments.length;
          hasChangesRequested = reviews.some(r => r.state === 'CHANGES_REQUESTED');
        } catch { /* best-effort */ }
      })(),
      // Resumo de CI: usa apenas os dados já disponíveis do run list (name, headBranch, url).
      // Elimina os 3× gh run view (cada um ~1.3s) que dominavam a fase 2.
      // Detalhe de jobs fica disponível via `gh run view <id>` manual se necessário.
      (async () => {
        ciErrors = failedRuns.map(run => ({ name: run.name, branch: run.headBranch, url: run.url, failedJobs: [] }));
      })(),
    ]);

    // ── 4. Build age ──────────────────────────────────────────────────────────

    const age = buildAge(distDir);

    // ── Montar output ─────────────────────────────────────────────────────────

    const details = [];

    // Branch
    details.push(`Branch: ${branch}`);

    // PR
    if (pr) {
      const draftLabel = pr.isDraft ? ' [DRAFT]' : '';
      details.push(`PR #${pr.number}${draftLabel}: ${pr.title}`);
      details.push(`  ${pr.url}`);
    } else {
      details.push(`PR: nenhum aberto → prismanage github sync pr <substring> para criar`);
    }

    // Board
    if (inProgress.length) {
      details.push('');
      for (const t of inProgress) {
        const num = t.number ? `#${t.number} ` : '';
        details.push(`Board: [In Progress] ${num}${t.title}`);
      }
    } else {
      details.push(`Board: nenhuma task In Progress`);
    }

    // Milestones — todos, com o ativo destacado
    details.push('');
    const activeMilestone = getActiveMilestone();
    try {
      if (allMilestones.length === 0) {
        details.push('Milestones: nenhum → prismanage github sync milestone <nome>');
      } else {
        details.push(`Milestones: ${allMilestones.length} encontrado(s)`);
        const sorted = allMilestones.sort((a, b) => b.number - a.number);
        const limit = 15;
        for (const m of sorted.slice(0, limit)) {
          const isActive = activeMilestone?.number === m.number;
          details.push(formatMilestone(m, isActive));
          if (isActive) {
            details.push(`    → ${milestoneDocPath(m.title, paths.root)}`);
          }
        }
        if (sorted.length > limit) {
          details.push(`  ... e mais ${sorted.length - limit} milestone(s) anterior(es)`);
        }
      }
    } catch {
      // Fallback: exibe apenas o ativo, se houver
      if (activeMilestone) {
        details.push(`Milestone: #${activeMilestone.number} "${activeMilestone.title}"`);
        details.push(`  → ${milestoneDocPath(activeMilestone.title, paths.root)}`);
      } else {
        details.push('Milestones: nenhum ativo → prismanage github sync milestone <nome>');
      }
    }

    // Reviews
    details.push('');
    if (!pr) {
      details.push('Reviews: N/A (sem PR)');
    } else if (reviewCount === 0) {
      details.push('Reviews: nenhuma pendente');
    } else {
      const changesLabel = hasChangesRequested ? ' ✗ CHANGES REQUESTED' : '';
      details.push(`Reviews: ${reviewCount} pendente(s)${changesLabel} → prismanage github check reviews --json`);
    }

    // Build
    details.push('');
    if (age) {
      details.push(`Build: dist/ gerado ${age}`);
    } else {
      details.push(`Build: dist/ não encontrado → prismanage build run full`);
    }

    // CI
    details.push('');
    if (ciErrors.length === 0) {
      details.push('CI: sem erros recentes');
    } else {
      for (const run of ciErrors) {
        details.push(`CI ✗ [${run.branch}] ${run.name}`);
        for (const { job, steps } of run.failedJobs) {
          const stepList = steps.length ? ` → ${steps.join(', ')}` : '';
          details.push(`  • ${job}${stepList}`);
        }
        details.push(`  ${run.url}`);
      }
    }

    // Ambiente
    details.push('');
    details.push(...formatEnvironmentForHuman(env));

    // ── Mensagem de resumo ────────────────────────────────────────────────────

    const prLabel = pr ? `PR #${pr.number}` : 'sem PR';
    const taskLabel = inProgress.length
      ? inProgress.map(t => (t.number ? `#${t.number}` : t.title.slice(0, 20))).join(', ')
      : 'sem task';
    const reviewLabel = reviewCount ? `${reviewCount} review(s)` : 'sem reviews';
    const buildLabel = age ? `build ${age}` : 'sem build';
    const ciLabel = ciErrors.length ? `${ciErrors.length} CI erro(s)` : 'CI ok';

    return {
      ok: true,
      message: `${branch} · ${prLabel} · ${taskLabel} · ${reviewLabel} · ${buildLabel} · ${ciLabel}`,
      details,
      environment: env,
    };
  },
};
