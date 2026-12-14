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

import fs from 'node:fs';
import path from 'node:path';
import {
  git,
  listWorktrees as sharedListWorktrees,
  isBranchCheckedOut as sharedIsBranchCheckedOut,
} from '../../lib/git.mjs';
import { reconcileWorktrees } from './worktrees.mjs';
import { isSessionAlive } from './process-detect.mjs';
import { discoverNodeModulesDirs } from './node-modules-link.mjs';
import { withFileLock } from '#lib/file-lock';

// ── Config (lê o bloco `agents` de manage.config.json, com defaults) ─────────

const DEFAULTS = {
  worktreesDir: 'worktrees',
  integrationBranch: 'master',
  branchPrefix: 'agent/',
};

/** Nome reservado da worktree efêmera de integração (não pode ser nome de agente). */
export const INTEGRATION_NAME = '_integration';

const NAME_RE = /^[a-z0-9][a-z0-9-]*$/;

/**
 * Nomes de dispositivo reservados do Windows (case-insensitive no FS):
 * `worktrees/con` (e afins) falha de forma críptica no `git worktree add`.
 */
const WINDOWS_RESERVED_RE = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/;

/** Teto generoso: acima disto o path completo estoura ENAMETOOLONG no Windows. */
const NAME_MAX_LEN = 128;

export function agentConfig(ctx) {
  return { ...DEFAULTS, ...(ctx?.config?.agents ?? {}) };
}

/** Mesmo diretório? No Windows o FS é case-insensitive — `C:\Repo` ≡ `c:\repo`. */
export function sameDir(a, b) {
  const ra = path.resolve(String(a));
  const rb = path.resolve(String(b));
  return process.platform === 'win32' ? ra.toLowerCase() === rb.toLowerCase() : ra === rb;
}

/** Valida o nome do agente. Retorna mensagem de erro, ou null se válido. */
export function validateName(name) {
  if (!name) return 'Informe o nome do agente. Ex.: senescal agent sync start dashboard';
  if (name === INTEGRATION_NAME) return `Nome reservado: "${INTEGRATION_NAME}".`;
  if (!NAME_RE.test(name)) {
    return 'Nome inválido. Use só letras minúsculas, números e hífen (ex.: dashboard, login-fix).';
  }
  if (WINDOWS_RESERVED_RE.test(name)) {
    return `Nome inválido: "${name}" é reservado no Windows (dispositivo).`;
  }
  if (name.length > NAME_MAX_LEN) {
    return `Nome inválido: máximo de ${NAME_MAX_LEN} caracteres.`;
  }
  return null;
}

/**
 * Canonicaliza o nome de um agente para casar com a convenção `issue-<N>` do
 * fluxo github. `parseIssueNumberFromBranch` (github/sync/pr.mjs) exige o literal
 * "issue-" na branch, e `issueWorktreeName` gera "issue-<N>". Um nome PURAMENTE
 * numérico ("42") vira "issue-42"; qualquer outro nome passa intacto.
 * Pura e idempotente: canonicalAgentName("issue-42") === "issue-42".
 * @param {string} name
 * @returns {string}
 */
export function canonicalAgentName(name) {
  const s = String(name ?? '').trim();
  // Zeros à esquerda preservados ("042" → "issue-042"): o contrato é só o
  // prefixo literal — parseIssueNumberFromBranch faz Number() e volta 42.
  // (Normalizar "042"→"issue-42" quebraria o naming já codificado em
  // test/agent-start-naming.test.mjs, frente paralela.)
  return /^\d+$/.test(s) ? `issue-${s}` : s;
}

// ── Nomenclatura de worktree de issue (#327) ───────────────────────────────────
// Padrão novo: `i<N>-<slug>` (ex.: `i305-multi-editor`). Slug extraído do
// título da issue — primeiras 3-4 palavras significativas, lowercase, hífens,
// sem caracteres especiais. Fallback: se o título for vazio/inválido, só `i<N>`.
//
// Backward-compat: worktrees antigas usam `issue-<N>` — os comandos de cleanup
// (sync done, agent prune) reconhecem ambos padrões (`i<N>-*` e `issue-<N>`).

/**
 * Palavras vazias de significado que são descartadas do slug (stopwords).
 * Lista pequena e intencional — crescem por demanda real, não por palpite.
 */
const SLUG_STOPWORDS = new Set([
  'a', 'o', 'as', 'os', 'um', 'uma', 'de', 'da', 'do', 'das', 'dos',
  'em', 'na', 'no', 'nas', 'nos', 'para', 'pra', 'pro', 'com', 'sem',
  'e', 'ou', 'the', 'of', 'in', 'on', 'at', 'to', 'for', 'and', 'is',
]);

/**
 * Extrai slug do título da issue: primeiras 4 palavras significativas,
 * lowercase, hífens, sem caracteres especiais.
 *
 * Regras:
 *   1. Remove prefixo de conventional commit (`feat(x):`, `refactor:`, etc.)
 *   2. Remove separadores (—, –, :) que separam subtítulos
 *   3. Remove parênteses/colchetes com conteúdo (detalhes)
 *   4. Remove stopwords (artigos/preposições curtos)
 *   5. Pega as primeiras 4 palavras restantes
 *
 * Pura — zero I/O, 100% testável.
 * @param {string} title
 * @returns {string} slug vazio se não houver palavras significativas
 */
export function extractTitleSlug(title) {
  const t = String(title ?? '').trim();
  if (!t) return '';

  // Remove prefixo conventional commit: "feat(scope): ..." → "..."
  let cleaned = t.replace(/^[a-z]+(\([^)]*\))?:\s*/i, '');
  // Remove separadores comuns (—, –, :) que separam subtítulos
  cleaned = cleaned.replace(/[—–:]/g, ' ');
  // Remove parênteses e colchetes com conteúdo (detalhes entre parênteses)
  cleaned = cleaned.replace(/[([][^)\]]*[)\]]/g, ' ');

  const words = cleaned
    .toLowerCase()
    .replace(/[^a-z0-9\s-]/g, '')
    .split(/\s+/)
    .filter((w) => w.length > 0 && !SLUG_STOPWORDS.has(w) && !/^\d+$/.test(w));

  // Pega 4 palavras significativas (4 dá nomes curtos e legíveis)
  return words.slice(0, 4).join('-');
}

/**
 * Nome determinístico da worktree de uma issue (#327 — nomenclatura nova).
 * Formato: `i<N>-<slug>` (ex.: `i305-multi-editor`).
 *
 * Fallback: se o título for vazio ou não produzir slug válido, usa só `i<N>`.
 * Limita a 40 chars (evita nomes de worktree gigantes).
 * Pura — testável sem rede.
 * @param {number} issueNumber
 * @param {string} [title]
 * @returns {string}
 */
export function buildIssueWorktreeName(issueNumber, title) {
  const slug = extractTitleSlug(title);
  return slug ? `i${issueNumber}-${slug}`.slice(0, 40) : `i${issueNumber}`;
}

/**
 * Verifica se um nome de worktree corresponde ao padrão de issue (novo ou legacy).
 * Aceita: `i<N>-*` (novo) e `issue-<N>` (legacy).
 * Retorna o número da issue se casar, null se não casar.
 * Pura — testável sem I/O.
 * @param {string} name
 * @returns {number|null}
 */
export function parseIssueWorktreeName(name) {
  const s = String(name ?? '').trim();
  // Padrão novo: i<N>-* (i305-multi-editor)
  const newMatch = s.match(/^i(\d+)(?:-.+)?$/);
  if (newMatch) return Number(newMatch[1]);
  // Padrão legacy: issue-<N>
  const legacyMatch = s.match(/^issue-(\d+)$/);
  if (legacyMatch) return Number(legacyMatch[1]);
  return null;
}

// ── Caminhos ─────────────────────────────────────────────────────────────────

/**
 * Sanitiza o `worktreesDir` configurado. Um valor vazio, `.`, absoluto ou com
 * `..` faria `worktreesRoot()` colidir com a raiz do projeto (ou escapar dela)
 * — e aí o GC varreria os SUBDIRETÓRIOS da raiz (docs/, dist/, ...), podendo
 * classificar um subdir vazio/sem-`.git` como órfão e apagá-lo. Nesses casos
 * cai no default seguro `worktrees` em vez de confiar na config.
 */
function safeWorktreesDir(configured) {
  const d = typeof configured === 'string' ? configured.trim() : '';
  if (!d || d === '.' || path.isAbsolute(d) || d.split(/[/\\]/).includes('..')) {
    return DEFAULTS.worktreesDir;
  }
  return d;
}

/**
 * Caminho da worktree PRINCIPAL do repositório — âncora canônica de toda
 * descoberta de worktrees (registry, roots do GC, guarda de escopo do prune).
 *
 * PORQUÊ (decisão D-02): um repo tem UM conjunto de worktrees e UM registry; a
 * descoberta não pode depender do cwd. Rodando de dentro de `.claude/worktrees/<x>`,
 * ancorar em `ctx.paths.root` faz os roots resolverem para DENTRO da worktree
 * vinculada — o GC devolve `items: []` e o radar fica cego, justamente onde as
 * sessões do Claude Code rodam. O git garante que a worktree principal é a
 * PRIMEIRA entrada de `git worktree list --porcelain`; `listWorktrees` já é
 * chamado em todos os fluxos, então reusá-la custa zero spawn extra.
 *
 * Fallback: fora de repo git (lista vazia) → `ctx.paths.root` (comportamento atual).
 * @param {object} ctx
 * @returns {string}
 */
export function mainWorktreePath(ctx) {
  return listWorktrees(ctx)[0]?.path ?? ctx.paths.root;
}

export function worktreesRoot(ctx) {
  return path.join(mainWorktreePath(ctx), safeWorktreesDir(agentConfig(ctx).worktreesDir));
}
export function worktreePath(ctx, name) {
  const root = worktreesRoot(ctx);
  const raw = String(name ?? '');
  // Rejeita ANTES do join: no POSIX, path.join(root, '/abs') vira filho da
  // raiz (o rel-check abaixo não dispararia); no Windows, absoluto ou com
  // separadores escaparia. Nome de agente é sempre simples (validateName).
  if (!raw || path.isAbsolute(raw) || raw.includes('/') || raw.includes('\\')) {
    throw new Error(`worktreePath: nome "${name}" inválido — esperado nome simples dentro de worktrees/`);
  }
  const target = path.join(root, raw);
  // Defesa em profundidade: validateName já roda nos plugins, mas esta função
  // é a âncora de TODOS os paths de worktree (remove/finish/provision) — um
  // nome com `..`, absoluto ou vazio NUNCA pode apontar para fora (ou para a
  // própria raiz, que um remove apagaria).
  const rel = path.relative(root, target);
  if (!rel || rel === '..' || rel.startsWith(`..${path.sep}`) || path.isAbsolute(rel)) {
    throw new Error(`worktreePath: nome "${name}" escapa de ${root} — esperado nome simples dentro de worktrees/`);
  }
  return target;
}
export function integrationPath(ctx) {
  return path.join(worktreesRoot(ctx), INTEGRATION_NAME);
}
export function branchName(ctx, name) {
  return agentConfig(ctx).branchPrefix + name;
}
/**
 * Raiz das worktrees ad hoc criadas por agentes de review/inspeção fora do
 * fluxo `agent sync start` (ex.: templates/claude/personas/pr-reviewer.md cria
 * `${workdir}/.claude/worktrees/review-pr-<n>` diretamente com `git worktree
 * add`). Nunca aparecem no registry nem casam com `branchPrefix` — por isso
 * `listAgents()` nunca as vê. Varrida pelo GC (`gatherGcInput`/`agent sync prune`).
 */
export function claudeWorktreesRoot(ctx) {
  return path.join(mainWorktreePath(ctx), '.claude', 'worktrees');
}

// ── Wrapper de git: fonte unica em lib/git.mjs (sem shell, seguro no Windows) ─
// Re-exportado para nao quebrar os imports existentes (`import { git } from
// '../lib/worktree.mjs'`) dos plugins do dominio agent.
export { git }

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
/** Escrita atômica (tmp + rename) — igual session-registry.mjs. */
function writeRegistry(ctx, reg) {
  const file = registryFile(ctx);
  fs.mkdirSync(worktreesRoot(ctx), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(reg, null, 2) + '\n', 'utf-8');
  fs.renameSync(tmp, file);
}
/**
 * Grava metadata do agente no registry, sob lock. `withFileLock` pode lançar
 * (timeout esperando um lock preso — ex.: outro processo crashou no meio da
 * seção crítica); esta função é void e best-effort por design (chamadores
 * como `provision.mjs` já toleram registry desatualizado — a fonte da verdade
 * de existência é a git worktree, não este arquivo), então o timeout vira
 * warn silencioso em vez de exceção não mapeada (review c1, issue #254).
 */
export function registrySet(ctx, name, meta) {
  try {
    withFileLock(registryFile(ctx), () => {
      const reg = readRegistry(ctx);
      reg.agents[name] = { ...(reg.agents[name] ?? {}), ...meta };
      writeRegistry(ctx, reg);
    });
  } catch (err) {
    ctx.log?.warn?.(`registrySet(${name}): lock indisponível, registry não atualizado (${err.message})`);
  }
}
/** Ver `registrySet` — mesmo tratamento de timeout de lock (best-effort, void). */
export function registryDelete(ctx, name) {
  try {
    withFileLock(registryFile(ctx), () => {
      const reg = readRegistry(ctx);
      delete reg.agents[name];
      writeRegistry(ctx, reg);
    });
  } catch (err) {
    ctx.log?.warn?.(`registryDelete(${name}): lock indisponível, registry não atualizado (${err.message})`);
  }
}

// ── Leitura de worktrees ─────────────────────────────────────────────────────
// O parsing de `git worktree list --porcelain` mora em #lib/git (compartilhado
// com o dominio `github` — deteccao de colisao de branch/worktree). Aqui ficam
// só wrappers ctx-based, pra nao quebrar os imports existentes dos plugins de
// `agent` (mesmo padrao do re-export de `git` acima).

/** Parseia `git worktree list --porcelain` em [{ path, head, branch?, detached? }]. */
export function listWorktrees(ctx) {
  return sharedListWorktrees(ctx.paths.root);
}

/** True se `branch` está com checkout em alguma worktree (opcionalmente exceto `exceptPath`). */
export function isBranchCheckedOut(ctx, branch, exceptPath = null) {
  return sharedIsBranchCheckedOut(ctx.paths.root, branch, exceptPath);
}

export function branchExists(ctx, branch) {
  return git(['show-ref', '--verify', '--quiet', `refs/heads/${branch}`], {
    cwd: ctx.paths.root,
    allowFail: true,
  }).ok;
}

/**
 * Verifica se o working dir principal está detached no TOPO da branch de
 * integração. No modelo master-fixo, agentes só devem iniciar trabalho nesse
 * estado; isso libera o ref de integração para merges sempre-ff e evita que
 * sessões paralelas corrompam a main.
 *
 * - Worktree isolada (!isMain) -> dono da própria árvore, permite.
 * - Dir principal attached em qualquer branch -> bloqueia.
 * - Dir principal detached, mas não no topo da integration branch -> bloqueia.
 * - force=true -> log.warn e permite (escape hatch).
 *
 * @param {object} ctx
 * @param {{ force?: boolean }} [opts]
 * @returns {{ ok: false, message: string, fix_hint: string }|null}
 */
export function requireDetachedMain(ctx, { force = false } = {}) {
  const cfg = agentConfig(ctx);
  const root = ctx.paths.root;

  const wts = listWorktrees(ctx);
  // sameDir: no Windows, ctx.paths.root pode vir com case diferente do
  // `git worktree list` (ex.: digitado minúsculo) — `resolve(x) === resolve(y)`
  // case-sensitive marcaria a principal como "isolada" e liberaria attached.
  const isMain = wts.length > 0 && sameDir(wts[0].path, root);

  // Worktree isolada: o agente é dono da própria árvore.
  if (!isMain) return null;

  const branchRes = git(['rev-parse', '--abbrev-ref', 'HEAD'], { cwd: root, allowFail: true });
  const branch = branchRes.ok && branchRes.stdout ? branchRes.stdout : 'HEAD';
  const detached = branch === 'HEAD';

  const headRes = git(['rev-parse', 'HEAD'], { cwd: root, allowFail: true });
  const headSha = headRes.ok ? headRes.stdout.trim() : null;

  const intb = cfg.integrationBranch;
  const intRes = git(['rev-parse', intb], { cwd: root, allowFail: true });
  const intSha = intRes.ok ? intRes.stdout.trim() : null;

  const atIntegrationTip = detached && headSha && intSha && headSha === intSha;

  if (atIntegrationTip) return null;

  if (force) {
    ctx.log?.warn?.(
      `requireDetachedMain: ignorado via --force (branch=${branch}, head=${headSha?.slice(0, 8) ?? '?'}, ` +
        `integration=${intb}@${intSha?.slice(0, 8) ?? '?'})`,
    );
    return null;
  }

  let message;
  let fixHint;
  if (!detached) {
    message = `Working dir principal está na branch "${branch}". Agentes devem trabalhar detached no topo de ${intb}.`;
    fixHint = `Rode "senescal agent sync detach" para colocar o diretório principal em detached HEAD no topo de ${intb}, ou use uma worktree isolada.`;
  } else if (!intSha) {
    message = `Working dir principal está detached, mas a branch de integração "${intb}" não existe localmente.`;
    fixHint = `Atualize os refs: git fetch origin ${intb}:${intb}.`;
  } else {
    message = `Working dir principal está detached, mas não no topo de ${intb} (${intSha.slice(0, 8)}).`;
    fixHint = `Rode "senescal agent sync detach" para re-posicionar o diretório principal no topo de ${intb}.`;
  }

  return { ok: false, message, fix_hint: fixHint };
}

/**
 * Sonda CANÔNICA (MFX-007) do attachment do working dir PRINCIPAL. Pura sobre
 * listWorktrees (1ª entrada = principal) — nenhum spawn/disco novo. Não
 * duplicar esta lógica: requireDetachedMain e session.mjs computam sinais
 * sobrepostos hoje; a consolidação sobre este helper fica para depois.
 * @param {object} ctx
 * @returns {{ known: boolean, attached: boolean, branch: string|null, holdsIntegration: boolean }}
 */
export function mainDirAttachment(ctx) {
  const main = listWorktrees(ctx)[0];
  if (!main) return { known: false, attached: false, branch: null, holdsIntegration: false };
  const intb = agentConfig(ctx).integrationBranch;
  const attached = !main.detached && !!main.branch;
  return {
    known: true,
    attached,
    branch: attached ? main.branch : null,
    holdsIntegration: attached && main.branch === intb,
  };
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

/**
 * Fonte ÚNICA de descoberta de sessões para o RADAR (decisão D-01): une os
 * agentes senescal (`listAgents`, branch `agent/*`) com as sessões do Claude
 * Code (worktrees git reais sob `<principal>/.claude/worktrees/`, qualquer
 * branch). Cada entrada carrega:
 *   - `source`: 'senescal' | 'claude-code'
 *   - `id`: identificador único por source — `agent/<nome>` | `claude/<nome>`
 *     (evita fundir um agente `x` com uma sessão claude `x`)
 * mais os campos que `agentFiles`/`detectOverlaps` consomem (`name`, `branch`,
 * `path`, `base`, `orphan`).
 *
 * As sessões claude-code NUNCA entram no registry nem nos fluxos DESTRUTIVOS
 * (`sync remove/finish/merge` seguem consumindo `listAgents`). Este helper é só
 * leitura-radar (`check list/status/session`).
 *
 * @param {object} ctx
 * @returns {Array<{ source: string, id: string, name: string, branch: string|null,
 *                    path: string|null, head: string|null, base: string, orphan: boolean,
 *                    task?: string, createdAt?: string|null }>}
 */
export function listSessions(ctx) {
  const cfg = agentConfig(ctx);
  const sessions = [];

  // (a) Agentes senescal — contrato de listAgents intacto, só estampado.
  for (const a of listAgents(ctx)) {
    sessions.push({ ...a, source: 'senescal', id: `${cfg.branchPrefix}${a.name}` });
  }

  // (b) Sessões do Claude Code — worktrees git reais sob a .claude/worktrees/ da
  // principal, com qualquer branch (inclusive detached). Fonte da verdade de
  // existência = git worktree list (nunca o registry).
  // Comparação case-insensitive no Windows (paths); ambos vêm de path.resolve,
  // então o separador é o nativo do OS (consistente dos dois lados).
  const ci = process.platform === 'win32';
  const norm = (p) => (ci ? path.resolve(p).toLowerCase() : path.resolve(p));
  const claudeRootKey = norm(claudeWorktreesRoot(ctx));
  // Path já representado como agente senescal (ex.: worktree agent/* criada sob
  // .claude/worktrees/) NÃO entra de novo como claude-code — duplicaria o path
  // no radar e criaria overlap falso da sessão consigo mesma em detectOverlaps.
  const seenPaths = new Set(sessions.filter((s) => s.path).map((s) => norm(s.path)));
  const usedIds = new Set(sessions.map((s) => s.id));
  for (const wt of listWorktrees(ctx)) {
    if (!wt.path) continue;
    const key = norm(wt.path);
    if (seenPaths.has(key)) continue;
    // só worktrees ESTRITAMENTE dentro de .claude/worktrees/ (a raiz em si não é worktree)
    if (!key.startsWith(claudeRootKey + path.sep)) continue;
    const branch = wt.branch ?? null;
    // Nome legível: branch sem o prefixo worktree- (convenção do harness), com
    // fallback no basename do diretório.
    const name = branch && branch.startsWith('worktree-')
      ? branch.slice('worktree-'.length)
      : path.basename(wt.path);
    // id ÚNICO por contrato: duas sessões podem derivar o mesmo nome (dir
    // `same` na branch feat/x × dir `other` na branch worktree-same) — nesse
    // caso desambigua com o basename do dir e, persistindo, sufixo numérico.
    let id = `claude/${name}`;
    if (usedIds.has(id)) {
      const byDir = `claude/${path.basename(wt.path)}`;
      id = byDir;
      for (let n = 2; usedIds.has(id); n++) id = `${byDir}-${n}`;
    }
    usedIds.add(id);
    seenPaths.add(key);
    sessions.push({
      source: 'claude-code',
      id,
      name,
      branch,
      path: wt.path,
      head: wt.head ?? null,
      base: cfg.integrationBranch,
      orphan: false,
    });
  }

  return sessions;
}

// ── Status / diffs ───────────────────────────────────────────────────────────

/** Status de sujeira da worktree (staged/modified/untracked). */
export function worktreeStatus(ctx, wtPath) {
  if (!wtPath || !fs.existsSync(wtPath)) {
    return { exists: false, clean: true, staged: 0, modified: 0, untracked: 0 };
  }
  const res = git(['status', '--porcelain'], { cwd: wtPath, allowFail: true });
  // Fail-closed: `git status` falhando (dir não-git, .git corrompido, safe.directory)
  // NÃO é árvore limpa — stdout vazio nesse caso apagaria trabalho via prune.
  if (!res.ok) return { exists: true, clean: false, staged: 0, modified: 0, untracked: 0 };
  const lines = res.stdout.split('\n').filter(Boolean);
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

/** Arquivos que a sessão tocou: commits (base...branch) + não-commitados.
 * Robusto a sessões sem branch de agente (claude-code, possivelmente detached):
 * o diff commitado só roda quando há base E branch; senão conta só o working dir. */
export function agentFiles(ctx, agent) {
  const files = new Set();
  // Commitados, relativos à merge-base com a base. Exige base e branch reais —
  // uma sessão claude-code detached (branch null) ou sem base pula esta parte e
  // reporta só os não-commitados, nunca `git diff null...null`.
  if (!agent.orphan && agent.base && agent.branch) {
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

/**
 * Cruza os arquivos de todas as sessões e devolve os tocados por 2+ sessões.
 * Chaveia por `id` (único por source: agent/<n> | claude/<n>) para não fundir
 * um agente senescal `x` com uma sessão claude `x`. O rótulo exibido é o
 * `name`, MAS quando duas sessões compartilham o mesmo nome (agent/x + claude/x)
 * o rótulo cai no `id` qualificado — senão a saída seria `['x','x']` e mataria a
 * desambiguação que o `id` existe pra dar.
 */
export function detectOverlaps(ctx, agents) {
  // Nomes usados por 2+ sessões (colisão entre sources) → exibir id, não name.
  const nameCounts = new Map();
  for (const a of agents) {
    const n = a.name ?? a.id;
    nameCounts.set(n, (nameCounts.get(n) ?? 0) + 1);
  }
  const labelOf = (a) => {
    const id = a.id ?? a.name;
    const name = a.name ?? a.id;
    return nameCounts.get(name) > 1 ? id : name;
  };

  const map = new Map(); // arquivo -> Map<id, label>
  for (const a of agents) {
    const id = a.id ?? a.name;
    for (const f of agentFiles(ctx, a)) {
      if (!map.has(f)) map.set(f, new Map());
      map.get(f).set(id, labelOf(a));
    }
  }
  const overlaps = [];
  for (const [file, byId] of map) {
    if (byId.size > 1) overlaps.push({ file, agents: [...byId.values()].sort() });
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
/**
 * [data-loss guard] Desvincula os `node_modules` linkados (junction no Windows /
 * symlink de dir no Unix, criados por `agent sync start` via node-modules-link.mjs)
 * ANTES de remover a worktree.
 *
 * PORQUÊ: `git worktree remove` faz delete recursivo do diretório. No Windows ele
 * SEGUE o reparse-point do junction e apaga o ALVO — o `node_modules` do dir
 * PRINCIPAL (e, observado em produção, arrastou o working tree principal junto).
 * Aqui removemos só o VÍNCULO, nunca o alvo. Um `node_modules` REAL na worktree
 * (não-symlink) é deixado intacto — o git o remove com segurança.
 *
 * Best-effort: nunca lança; link irremovível/ausente cai pro git worktree remove.
 * @param {string} wtPath
 * @returns {string[]} rels desvinculados ('' = raiz)
 */
export function unlinkNodeModulesLinks(wtPath) {
  const unlinked = [];
  if (!wtPath || !fs.existsSync(wtPath)) return unlinked;
  for (const rel of discoverNodeModulesDirs(wtPath)) {
    const linkPath = path.join(wtPath, rel, 'node_modules');
    try {
      if (!fs.lstatSync(linkPath).isSymbolicLink()) continue; // dir real → deixa o git
      try { fs.unlinkSync(linkPath); } catch { fs.rmdirSync(linkPath); } // junction Windows
      unlinked.push(rel);
    } catch {
      /* best-effort: já sumiu ou irremovível — git worktree remove lida */
    }
  }
  return unlinked;
}

/**
 * [data-loss guard] Desvincula TODO symlink de diretório (junction de
 * node_modules em qualquer profundidade) da worktree. `unlinkNodeModulesLinks`
 * só alcança raiz/1º nível/globs de workspace — um junction mais fundo
 * (ex.: `packages/cli/node_modules` sem pnpm-workspace.yaml) é SEGUIDO pelo
 * `git worktree remove`, que apaga o ALVO (o node_modules do principal).
 * Nunca desce por symlink; não desce por `node_modules` real (caro e o
 * guard de symlink de dir cobre o caso do próprio node_modules linkado).
 * Devolve os que não conseguiu desvincular em `remaining` — o chamador deve
 * ABORTAR a remoção em vez de prosseguir.
 * @param {string} wtPath
 * @returns {{ unlinked: string[], remaining: string[] }}
 */
export function unlinkDeepDirLinks(wtPath) {
  const unlinked = [];
  const remaining = [];
  const walk = (dir) => {
    let entries;
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const e of entries) {
      if (e.name === '.git') continue;
      const p = path.join(dir, e.name);
      let lst;
      try { lst = fs.lstatSync(p); } catch { continue; }
      if (lst.isSymbolicLink()) {
        let targetIsDir = false;
        try { targetIsDir = fs.statSync(p).isDirectory(); } catch { /* alvo sumiu: o link não arrasta nada */ }
        if (!targetIsDir) continue;
        try { fs.unlinkSync(p); } catch {
          try { fs.rmdirSync(p); } catch { remaining.push(p); continue; }
        }
        unlinked.push(p);
        continue;
      }
      if (lst.isDirectory() && e.name !== 'node_modules') walk(p);
    }
  };
  if (wtPath && fs.existsSync(wtPath)) walk(wtPath);
  return { unlinked, remaining };
}

export function teardownAgent(ctx, name, { deleteBranch = true, force = false } = {}) {
  const done = [];
  const wtPath = worktreePath(ctx, name);

  // [data-loss guard] Desfaz os junctions de node_modules ANTES do git worktree
  // remove — senão, no Windows, o remove segue o junction e apaga o node_modules
  // do dir PRINCIPAL. Ver unlinkNodeModulesLinks.
  const unlinked = unlinkNodeModulesLinks(wtPath);
  if (unlinked.length) {
    done.push(`node_modules desvinculado (junction) antes de remover: ${unlinked.map((r) => r || '.').join(', ')}`);
  }

  // [data-loss guard] Junction profunda fora do alcance de
  // unlinkNodeModulesLinks seria seguida pelo git worktree remove e
  // apagaria o alvo no principal. Desvincula tudo; se sobrar link
  // conhecido, ABORTA sem remover nada (nem worktree, nem branch, nem registry).
  const deep = unlinkDeepDirLinks(wtPath);
  if (deep.unlinked.length) {
    done.push(`symlink(s) de diretorio desvinculado(s) antes de remover: ${deep.unlinked.length}`);
  }
  if (deep.remaining.length) {
    done.push(`ABORTADO: symlink(s) de diretorio nao desvinculado(s): ${deep.remaining.join(', ')} — remova os links manualmente (unlink do junction, nunca recursivo) e rode de novo`);
    return done;
  }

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

// ── GC / reconciliação (agent check list, agent sync prune) ─────────────────
// Coleta (impura: fs + git) dos dados que `reconcileWorktrees` (função PURA,
// em ./worktrees.mjs) classifica em active/stale/orphan-*. Ver ali o porquê:
// registry pode zerar enquanto worktrees git e dirs órfãos ficam no disco, e
// `git worktree prune` não cobre "diretório existe mas não é worktree".

/**
 * Varre um diretório (ex.: worktreesRoot() ou claudeWorktreesRoot()) e devolve,
 * para cada SUBDIRETÓRIO direto, um resumo factual (sem julgamento): se está
 * vazio e se tem vínculo `.git` — dado bruto para `reconcileWorktrees`.
 * Nunca lança: diretório ausente ou ilegível devolve [].
 * @param {string} dir
 * @returns {Array<{ name: string, path: string, isEmpty: boolean, hasGitLink: boolean }>}
 */
export function scanWorktreeCandidateDirs(dir) {
  let entries;
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return [];
  }
  const out = [];
  for (const e of entries) {
    if (!e.isDirectory() && !e.isSymbolicLink()) continue; // ignora .registry.json e outros arquivos soltos
    const p = path.join(dir, e.name);
    let inner = [];
    try {
      inner = fs.readdirSync(p);
    } catch {
      // Entrada não-listável (ex.: symlink quebrado) — trata como vazia/sem .git.
    }
    out.push({
      name: e.name,
      path: p,
      isEmpty: inner.length === 0,
      hasGitLink: inner.includes('.git'),
    });
  }
  return out;
}

/**
 * Coleta TODOS os dados (registro + git worktree list + dirs em worktrees/ e
 * .claude/worktrees/ + branches já mergeadas) que `reconcileWorktrees` precisa
 * pra classificar. Único ponto com side-effects (fs/git) desta reconciliação —
 * o consumido (`reconcileWorktrees`) é 100% puro/testável.
 * @param {object} ctx
 * @returns {import('./worktrees.mjs').ReconcileInput}
 */
export function gatherGcInput(ctx) {
  const cfg = agentConfig(ctx);
  // Ancora na worktree principal (D-02): rodando de dentro de uma worktree
  // vinculada, ctx.paths.root apontaria pra ela e o GC varreria o lugar errado.
  const root = mainWorktreePath(ctx);
  const wtRoot = worktreesRoot(ctx);
  const claudeRoot = claudeWorktreesRoot(ctx);

  const registry = readRegistry(ctx);
  const worktrees = listWorktrees(ctx);

  // Branches de agente (das worktrees reais, exceto a efêmera de integração)
  // já ABSORVIDAS na branch de integração — candidatas a encerrar.
  // `merge-base --is-ancestor` SOZINHO não basta: é reflexivo (uma branch fresca,
  // com 0 commits próprios, "é ancestral" da integração assim que ela avança por
  // QUALQUER motivo). O sinal que distingue "trabalho merged" de "branch fresca/
  // tracking": o tip de uma branch merged via `--no-ff` (política do repo: merge
  // normal, nunca squash) entra como 2º pai do merge e NÃO fica na linha de
  // first-parent da integração; o de uma branch fresca É um commit da própria
  // linha de master. Então: is-ancestor E tip FORA do first-parent da integração.
  const mergedBranches = new Set();
  const firstParents = (() => {
    const r = git(['rev-list', '--first-parent', cfg.integrationBranch], { cwd: root, allowFail: true });
    // Fail-closed: sem a linha first-parent não há como distinguir branch fresca
    // de mergeada — conjunto vazio marcaria TODA branch ancestral como absorvida.
    return r.ok ? new Set(r.stdout.split('\n').map((s) => s.trim()).filter(Boolean)) : null;
  })();
  // Considera as branches das worktrees reais (exceto a principal, sem branch).
  // Inclui branches NÃO-agent/* (sessões do Claude Code) para o RAD-008: uma
  // sessão claude cuja branch já foi absorvida na integração é anotada como
  // candidata a encerramento manual — mesmo critério de merged dos agentes.
  for (const wt of worktrees) {
    if (!wt.branch) continue;
    const isAncestor = git(['merge-base', '--is-ancestor', wt.branch, cfg.integrationBranch], {
      cwd: root,
      allowFail: true,
    }).ok;
    if (!isAncestor) continue;
    const tip = git(['rev-parse', wt.branch], { cwd: root, allowFail: true });
    if (firstParents && tip.ok && !firstParents.has(tip.stdout.trim())) mergedBranches.add(wt.branch);
  }

  return {
    registry,
    worktrees,
    mainPath: root,
    worktreesRoot: wtRoot,
    claudeWorktreesRoot: claudeRoot,
    worktreeDirs: scanWorktreeCandidateDirs(wtRoot),
    claudeDirs: scanWorktreeCandidateDirs(claudeRoot),
    branchPrefix: cfg.branchPrefix,
    integrationBranch: cfg.integrationBranch,
    integrationWorktreeName: INTEGRATION_NAME,
    mergedBranches,
    isSessionAliveFn: isSessionAlive, // #398: detector impuro (cross-platform)
  };
}

/** Reconcilia (ver ./worktrees.mjs) usando os dados coletados de `ctx`. Atalho para os plugins. */
export function reconcileGc(ctx) {
  return reconcileWorktrees(gatherGcInput(ctx));
}
