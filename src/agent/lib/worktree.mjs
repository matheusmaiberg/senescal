/**
 * agent/lib/worktree.mjs — Helpers para o domínio `agent`
 *
 * Suporte a múltiplos agentes (abas do Claude Code) trabalhando no mesmo
 * projeto em paralelo, cada um numa git worktree + branch isolada.
 *
 * Modelo: cada agente tem uma branch `agent/<nome>` e uma worktree em
 * `worktrees/<nome>/`. Todos compartilham o mesmo `.git` (mesmo object store),
 * então as branches se enxergam e o merge é local, sem precisar de remoto.
 *
 * Tudo aqui é síncrono (spawnSync) — segue o padrão de github/sync/push.mjs.
 */

import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

// ── Config (lê o bloco `agents` de manage.config.json, com defaults) ─────────

const DEFAULTS = {
  worktreesDir: 'worktrees',
  integrationBranch: 'master',
  branchPrefix: 'agent/',
};

/** Nome reservado da worktree efêmera de integração (não pode ser nome de agente). */
export const INTEGRATION_NAME = '_integration';

const NAME_RE = /^[a-z0-9][a-z0-9-]*$/;

export function agentConfig(ctx) {
  return { ...DEFAULTS, ...(ctx?.config?.agents ?? {}) };
}

/** Valida o nome do agente. Retorna mensagem de erro, ou null se válido. */
export function validateName(name) {
  if (!name) return 'Informe o nome do agente. Ex.: manage agent sync start dashboard';
  if (name === INTEGRATION_NAME) return `Nome reservado: "${INTEGRATION_NAME}".`;
  if (!NAME_RE.test(name)) {
    return 'Nome inválido. Use só letras minúsculas, números e hífen (ex.: dashboard, login-fix).';
  }
  return null;
}

// ── Caminhos ─────────────────────────────────────────────────────────────────

export function worktreesRoot(ctx) {
  return path.join(ctx.paths.root, agentConfig(ctx).worktreesDir);
}
export function worktreePath(ctx, name) {
  return path.join(worktreesRoot(ctx), name);
}
export function integrationPath(ctx) {
  return path.join(worktreesRoot(ctx), INTEGRATION_NAME);
}
export function branchName(ctx, name) {
  return agentConfig(ctx).branchPrefix + name;
}

// ── Wrapper de git (spawnSync — sem shell, seguro no Windows) ────────────────

/**
 * Roda `git <args>`. Por padrão lança em falha; com allowFail devolve o status.
 * @returns {{ ok: boolean, stdout: string, stderr: string, status: number }}
 */
export function git(args, { cwd, allowFail = false } = {}) {
  const res = spawnSync('git', args, { cwd, encoding: 'utf-8' });
  const stdout = (res.stdout ?? '').replace(/\r\n/g, '\n').trim();
  const stderr = (res.stderr ?? '').replace(/\r\n/g, '\n').trim();
  if (res.status !== 0 && !allowFail) {
    throw new Error(`git ${args.join(' ')} falhou: ${stderr || stdout || 'erro desconhecido'}`);
  }
  return { ok: res.status === 0, stdout, stderr, status: res.status ?? 1 };
}

// ── Registry (metadata local; fonte da verdade da existência = git worktree) ──

function registryFile(ctx) {
  return path.join(worktreesRoot(ctx), '.registry.json');
}
export function readRegistry(ctx) {
  try {
    const parsed = JSON.parse(fs.readFileSync(registryFile(ctx), 'utf-8'));
    return parsed && typeof parsed === 'object' ? { agents: parsed.agents ?? {} } : { agents: {} };
  } catch {
    return { agents: {} };
  }
}
function writeRegistry(ctx, reg) {
  fs.mkdirSync(worktreesRoot(ctx), { recursive: true });
  fs.writeFileSync(registryFile(ctx), JSON.stringify(reg, null, 2) + '\n', 'utf-8');
}
export function registrySet(ctx, name, meta) {
  const reg = readRegistry(ctx);
  reg.agents[name] = { ...(reg.agents[name] ?? {}), ...meta };
  writeRegistry(ctx, reg);
}
export function registryDelete(ctx, name) {
  const reg = readRegistry(ctx);
  delete reg.agents[name];
  writeRegistry(ctx, reg);
}

// ── Leitura de worktrees ─────────────────────────────────────────────────────

/** Parseia `git worktree list --porcelain` em [{ path, head, branch?, detached? }]. */
export function listWorktrees(ctx) {
  const out = git(['worktree', 'list', '--porcelain'], { cwd: ctx.paths.root, allowFail: true }).stdout;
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

/** True se `branch` está com checkout em alguma worktree (opcionalmente exceto `exceptPath`). */
export function isBranchCheckedOut(ctx, branch, exceptPath = null) {
  return listWorktrees(ctx).some(
    (w) => w.branch === branch && (!exceptPath || path.resolve(w.path) !== path.resolve(exceptPath)),
  );
}

export function branchExists(ctx, branch) {
  return git(['show-ref', '--verify', '--quiet', `refs/heads/${branch}`], {
    cwd: ctx.paths.root,
    allowFail: true,
  }).ok;
}

/**
 * Reconcilia worktrees (fonte da verdade) + registry (metadata) numa lista de
 * agentes. Worktree com branch `agent/*` vira agente; entrada de registry sem
 * worktree vira agente "órfão" (limpável).
 */
export function listAgents(ctx) {
  const cfg = agentConfig(ctx);
  const reg = readRegistry(ctx).agents;
  const byName = new Map();

  for (const wt of listWorktrees(ctx)) {
    if (!wt.branch || !wt.branch.startsWith(cfg.branchPrefix)) continue;
    const name = wt.branch.slice(cfg.branchPrefix.length);
    if (name === INTEGRATION_NAME) continue;
    byName.set(name, {
      name,
      branch: wt.branch,
      path: wt.path,
      head: wt.head ?? null,
      base: reg[name]?.base ?? cfg.integrationBranch,
      task: reg[name]?.task ?? '',
      createdAt: reg[name]?.createdAt ?? null,
      orphan: false,
    });
  }
  for (const [name, meta] of Object.entries(reg)) {
    if (byName.has(name)) continue;
    byName.set(name, {
      name,
      branch: cfg.branchPrefix + name,
      path: meta.path ?? null,
      head: null,
      base: meta.base ?? cfg.integrationBranch,
      task: meta.task ?? '',
      createdAt: meta.createdAt ?? null,
      orphan: true,
    });
  }
  return [...byName.values()].sort((a, b) => a.name.localeCompare(b.name));
}

// ── Status / diffs ───────────────────────────────────────────────────────────

/** Status de sujeira da worktree (staged/modified/untracked). */
export function worktreeStatus(ctx, wtPath) {
  if (!wtPath || !fs.existsSync(wtPath)) {
    return { exists: false, clean: true, staged: 0, modified: 0, untracked: 0 };
  }
  const lines = git(['status', '--porcelain'], { cwd: wtPath, allowFail: true }).stdout.split('\n').filter(Boolean);
  let staged = 0, modified = 0, untracked = 0;
  for (const l of lines) {
    if (l.startsWith('??')) { untracked++; continue; }
    if (l[0] !== ' ') staged++;
    if (l[1] !== ' ') modified++;
  }
  return { exists: true, clean: lines.length === 0, staged, modified, untracked };
}

/** ahead/behind de `branch` em relação a `base`. */
export function aheadBehind(ctx, branch, base) {
  const res = git(['rev-list', '--left-right', '--count', `${base}...${branch}`], {
    cwd: ctx.paths.root,
    allowFail: true,
  });
  if (!res.ok) return { ahead: 0, behind: 0 };
  const [behind, ahead] = res.stdout.split(/\s+/).map((n) => Number(n) || 0);
  return { ahead, behind };
}

/** Último commit de um ref: "<hash curto> <assunto>". */
export function lastCommit(ctx, ref) {
  return git(['log', '-1', '--format=%h %s', ref], { cwd: ctx.paths.root, allowFail: true }).stdout;
}

/** Arquivos que a branch do agente tocou: commits (base...branch) + não-commitados. */
export function agentFiles(ctx, agent) {
  const files = new Set();
  // Commitados, relativos à merge-base com a base
  if (!agent.orphan) {
    const res = git(['diff', '--name-only', `${agent.base}...${agent.branch}`], {
      cwd: ctx.paths.root,
      allowFail: true,
    });
    if (res.ok) res.stdout.split('\n').filter(Boolean).forEach((f) => files.add(f));
  }
  // Não-commitados na worktree do agente (status --porcelain)
  if (agent.path && fs.existsSync(agent.path)) {
    const res = git(['status', '--porcelain'], { cwd: agent.path, allowFail: true });
    if (res.ok) {
      for (const line of res.stdout.split('\n').filter(Boolean)) {
        let p = line.slice(3).trim();
        const arrow = p.indexOf(' -> '); // rename: "old -> new"
        if (arrow !== -1) p = p.slice(arrow + 4);
        files.add(p.replace(/^"|"$/g, ''));
      }
    }
  }
  return [...files];
}

/** Cruza os arquivos de todos os agentes e devolve os tocados por 2+ agentes. */
export function detectOverlaps(ctx, agents) {
  const map = new Map(); // arquivo -> Set<nome>
  for (const a of agents) {
    for (const f of agentFiles(ctx, a)) {
      if (!map.has(f)) map.set(f, new Set());
      map.get(f).add(a.name);
    }
  }
  const overlaps = [];
  for (const [file, names] of map) {
    if (names.size > 1) overlaps.push({ file, agents: [...names].sort() });
  }
  return overlaps.sort((a, b) => a.file.localeCompare(b.file));
}

// ── Merge ────────────────────────────────────────────────────────────────────

/**
 * Pré-visualiza o merge da branch do agente na branch de integração SEM tocar
 * em nada, via `git merge-tree --write-tree` (git ≥ 2.38).
 * @returns {{ cleanlyMerges: boolean, conflicts: string[] }}
 */
export function previewMerge(ctx, name) {
  const cfg = agentConfig(ctx);
  const res = git(['merge-tree', '--write-tree', '--name-only', cfg.integrationBranch, branchName(ctx, name)], {
    cwd: ctx.paths.root,
    allowFail: true,
  });
  if (res.status === 0) return { cleanlyMerges: true, conflicts: [] };
  if (res.status === 1) {
    // Saída do merge-tree --name-only: linha 0 = OID da árvore; em seguida os
    // nomes dos arquivos em conflito (um por linha) até uma linha em branco;
    // depois vêm mensagens informativas ("Auto-merging…", "CONFLICT…") que ignoramos.
    const lines = res.stdout.split('\n');
    const conflicts = [];
    for (let i = 1; i < lines.length; i++) {
      if (lines[i] === '') break;
      conflicts.push(lines[i]);
    }
    return { cleanlyMerges: false, conflicts };
  }
  throw new Error(res.stderr || 'git merge-tree falhou (revisão inválida?)');
}

/**
 * Integra a branch do agente na branch de integração de forma SEGURA:
 *  - Se houver conflito → não faz nada, devolve os arquivos.
 *  - Se a branch de integração está com checkout em outra worktree (ex.: master
 *    em uso pela aba principal) → NÃO move o ref; devolve status 'pending'.
 *  - Caso contrário → faz o merge numa worktree efêmera detached e avança o ref.
 *
 * Nunca toca o working dir principal nem a worktree de outro agente.
 *
 * @returns {{ status: 'conflict'|'pending'|'merged', conflicts?: string[],
 *             sha?: string, integrationBranch: string, branch: string }}
 */
export function mergeAgent(ctx, name) {
  const cfg = agentConfig(ctx);
  const intb = cfg.integrationBranch;
  const branch = branchName(ctx, name);

  const preview = previewMerge(ctx, name);
  if (!preview.cleanlyMerges) {
    return { status: 'conflict', conflicts: preview.conflicts, integrationBranch: intb, branch };
  }

  // master (ou a branch de integração) em uso por outra worktree → não mexer.
  if (isBranchCheckedOut(ctx, intb)) {
    return { status: 'pending', integrationBranch: intb, branch };
  }

  // Branch de integração livre: merge real numa worktree efêmera detached.
  const intPath = integrationPath(ctx);
  git(['worktree', 'remove', '--force', intPath], { cwd: ctx.paths.root, allowFail: true });
  git(['worktree', 'add', '--detach', intPath, intb], { cwd: ctx.paths.root });
  try {
    const m = git(['merge', '--no-ff', '--no-edit', branch], { cwd: intPath, allowFail: true });
    if (m.status !== 0) {
      git(['merge', '--abort'], { cwd: intPath, allowFail: true });
      return { status: 'conflict', conflicts: previewMerge(ctx, name).conflicts, integrationBranch: intb, branch };
    }
    const sha = git(['rev-parse', 'HEAD'], { cwd: intPath }).stdout;
    git(['update-ref', `refs/heads/${intb}`, sha], { cwd: ctx.paths.root });
    return { status: 'merged', sha, integrationBranch: intb, branch };
  } finally {
    git(['worktree', 'remove', '--force', intPath], { cwd: ctx.paths.root, allowFail: true });
  }
}

/** Remove a worktree e a branch de um agente. Devolve as ações executadas. */
export function teardownAgent(ctx, name, { deleteBranch = true, force = false } = {}) {
  const done = [];
  const wtPath = worktreePath(ctx, name);

  const rmArgs = ['worktree', 'remove', ...(force ? ['--force'] : []), wtPath];
  if (git(rmArgs, { cwd: ctx.paths.root, allowFail: true }).ok) {
    done.push(`worktree removida: ${wtPath}`);
  }
  git(['worktree', 'prune'], { cwd: ctx.paths.root, allowFail: true });

  if (deleteBranch) {
    const br = git(['branch', force ? '-D' : '-d', branchName(ctx, name)], { cwd: ctx.paths.root, allowFail: true });
    if (br.ok) done.push(`branch apagada: ${branchName(ctx, name)}`);
  }

  registryDelete(ctx, name);
  done.push('registry atualizado');
  return done;
}
