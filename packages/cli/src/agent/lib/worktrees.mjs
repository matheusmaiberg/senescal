/**
 * agent/lib/worktrees.mjs — Reconciliação PURA de worktrees (GC).
 *
 * Problema real (diagnosticado): `worktrees/.registry.json` pode zerar
 * (`{"agents":{}}`) enquanto worktrees git e diretórios órfãos continuam no
 * disco. Acumulam três tipos de resíduo que a varredura atual nunca vê:
 *   1. Diretórios vazios em `worktrees/` (ex.: `git worktree add` interrompido
 *      antes de terminar).
 *   2. Diretórios "dangling" — têm arquivos, mas não são (mais) uma worktree
 *      git válida (ex.: `git worktree remove --force` travou num arquivo
 *      bloqueado no Windows e deixou resíduo).
 *   3. Worktrees git REAIS mas fora da convenção `agent/*`, criadas ad hoc em
 *      `.claude/worktrees/` por outros agentes (ex.:
 *      templates/claude/agents/pr-reviewer.md cria
 *      `.claude/worktrees/review-pr-<n>` direto via `git worktree add`) — nunca
 *      entram no registry e não casam com o filtro de branch de
 *      `listAgents()`, então ficam invisíveis pra sempre.
 *
 * `git worktree prune` não cobre nada disso: ele só limpa a metadata do
 * `.git` para worktrees cujo diretório JÁ sumiu do disco.
 *
 * Este módulo faz SÓ a classificação. Recebe dados já coletados (registro,
 * `git worktree list` parseado, listagem de diretórios, branches já
 * mergeadas) e devolve uma lista de itens rotulados com o motivo — zero rede,
 * zero fs, zero git aqui dentro, 100% testável com objetos literais. A coleta
 * (impura) mora em `worktree.mjs` (`gatherGcInput`), consumida por
 * `agent check list` e `agent sync prune`.
 *
 * Classificação (`kind`):
 *   - active                    — worktree git real, branch `agent/*`, com
 *                                 entrada no registro (ou é a worktree
 *                                 efêmera `_integration` — nunca tocar).
 *   - stale                     — worktree git real, branch `agent/*` já
 *                                 mergeada na branch de integração — pronta
 *                                 pra encerrar (`agent sync finish`/`remove`).
 *   - claude-session            — worktree git real sob `.claude/worktrees/`
 *                                 com branch fora da convenção `agent/*`: uma
 *                                 sessão VIVA do Claude Code. NUNCA prunável;
 *                                 reportada como intocada, não como resíduo.
 *   - orphan-untracked-worktree — worktree git real dentro de `worktrees/` ou
 *                                 `.claude/worktrees/`, mas SEM entrada no
 *                                 registro (registro zerado/perdido, ou
 *                                 worktree ad hoc fora da convenção `agent/*`).
 *   - orphan-empty              — diretório vazio, não é worktree git.
 *   - orphan-dangling           — diretório com arquivos mas SEM nenhum `.git`
 *                                 — cópia órfã (resíduo de fs; prunável).
 *   - orphan-dangling-gitlink   — diretório COM `.git` mas fora do `git worktree
 *                                 list` (worktree deslistada com trabalho, ou
 *                                 repo git aninhado) — NUNCA removido
 *                                 automaticamente, só avisado (perda de dados).
 *   - orphan-registry           — entrada fantasma no registro: nenhuma
 *                                 worktree git corresponde a ela.
 *   - orphan-nested-worktree    — worktree git aninhada dentro de outra worktree
 *                                 (ex.: `worktrees/ide/worktrees/<nome>`). Criada
 *                                 pelo bug #365 quando um agente criou worktree
 *                                 dentro de worktree. Detectada pelo scan recursivo
 *                                 `findNestedWorktrees`. Removível (avisa se houver
 *                                 trabalho não-commitado).
 */

import path from 'node:path';

/** Vocabulário fechado de classificação — usar estas constantes em vez de string literal. */
export const KIND = Object.freeze({
  ACTIVE: 'active',
  STALE: 'stale',
  CLAUDE_SESSION: 'claude-session',
  CLAUDE_SESSION_STALE: 'claude-session-stale',
  ORPHAN_UNTRACKED_WORKTREE: 'orphan-untracked-worktree',
  ORPHAN_EMPTY: 'orphan-empty',
  ORPHAN_DANGLING: 'orphan-dangling',
  ORPHAN_DANGLING_GITLINK: 'orphan-dangling-gitlink',
  ORPHAN_REGISTRY: 'orphan-registry',
  ORPHAN_NESTED_WORKTREE: 'orphan-nested-worktree',
});

/**
 * Kinds que `agent sync prune` pode apagar SOZINHO (sem confirmação): nunca
 * incluem uma worktree git real ou uma branch — só resíduo de filesystem.
 */
export const PRUNABLE_KINDS = Object.freeze([KIND.ORPHAN_EMPTY, KIND.ORPHAN_DANGLING]);

/**
 * @typedef {{ name: string, path: string, isEmpty: boolean, hasGitLink: boolean }} DirEntry
 * @typedef {{ path: string, branch?: string|null, head?: string, detached?: boolean, bare?: boolean }} GitWorktree
 * @typedef {{ kind: string, name: string, path: string|null, branch: string|null,
 *             registered: boolean, root: 'worktrees'|'claude'|null, reason: string }} ReconcileItem
 * @typedef {{
 *   registry?: { agents?: Record<string, { path?:string, branch?:string, base?:string, task?:string, createdAt?:string }> },
 *   worktrees?: GitWorktree[],
 *   mainPath?: string,
 *   worktreesRoot?: string,
 *   claudeWorktreesRoot?: string,
 *   worktreeDirs?: DirEntry[],
 *   claudeDirs?: DirEntry[],
 *   branchPrefix?: string,
 *   integrationBranch?: string,
 *   integrationWorktreeName?: string,
 *   mergedBranches?: Set<string>|string[],
 *   caseInsensitivePaths?: boolean,
 *   isSessionAliveFn?: (wtPath: string) => boolean,
 * }} ReconcileInput
 */

/** Normaliza um path pra comparação (absoluto; lowercase se `caseInsensitive`). null-safe. */
function keyOf(p, caseInsensitive) {
  if (!p) return null;
  const resolved = path.resolve(p);
  return caseInsensitive ? resolved.toLowerCase() : resolved;
}

const ROOT_LABEL = { worktrees: 'worktrees', claude: '.claude/worktrees' };

/**
 * Reconcilia registro + `git worktree list` + listagem de diretórios numa
 * lista única e classificada. PURA: nenhuma chamada de rede/fs/git — todos os
 * dados já vêm coletados pelo chamador (ver `gatherGcInput` em `worktree.mjs`).
 *
 * @param {ReconcileInput} [input]
 * @returns {{ items: ReconcileItem[], summary: Record<string, number> }}
 */
export function reconcileWorktrees(input = {}) {
  const {
    registry,
    worktrees = [],
    mainPath = null,
    worktreesRoot = null,
    claudeWorktreesRoot = null,
    worktreeDirs = [],
    claudeDirs = [],
    branchPrefix = 'agent/',
    integrationBranch = 'master',
    integrationWorktreeName = '_integration',
    mergedBranches = [],
    caseInsensitivePaths = process.platform === 'win32',
    isSessionAliveFn = null,
  } = input;

  const merged = mergedBranches instanceof Set ? mergedBranches : new Set(mergedBranches);
  const registryAgents = (registry && registry.agents) || {};
  const registryByName = new Map(Object.entries(registryAgents));

  const K = (p) => keyOf(p, caseInsensitivePaths);
  const mainKey = K(mainPath);
  const worktreesRootKey = K(worktreesRoot);
  const claudeRootKey = K(claudeWorktreesRoot);

  const rootLabelOf = (p) => {
    const k = K(p);
    if (!k) return null;
    if (worktreesRootKey && (k === worktreesRootKey || k.startsWith(worktreesRootKey + path.sep))) return 'worktrees';
    if (claudeRootKey && (k === claudeRootKey || k.startsWith(claudeRootKey + path.sep))) return 'claude';
    return null;
  };

  const items = [];
  const claimedPathKeys = new Set(); // paths de worktrees git reais já classificadas (evita duplicar com o scan de dirs)
  const claimedNames = new Set(); // nomes de agente "reivindicados" por uma worktree git real

  // 0) Detectar worktrees aninhadas (bug #365) ANTES da classificação normal.
  // Worktrees aninhadas são aquelas dentro de outra worktree (ex.: worktrees/ide/worktrees/<nome>).
  // Elas devem ser classificadas como orphan-nested-worktree, não como orphan-untracked-worktree.
  const nestedWorktrees = findNestedWorktrees(worktrees, mainPath);
  const nestedPathKeys = new Set(nestedWorktrees.map((n) => K(n.path)));

  // Adiciona itens para worktrees aninhadas
  for (const nested of nestedWorktrees) {
    const wt = worktrees.find((w) => w && K(w.path) === K(nested.path));
    const name = path.basename(nested.path);
    const branch = wt?.branch ?? null;
    items.push({
      kind: KIND.ORPHAN_NESTED_WORKTREE,
      name,
      path: nested.path,
      branch,
      registered: false,
      root: rootLabelOf(nested.path),
      reason: `worktree aninhada dentro de "${nested.parentPath}" (profundidade ${nested.depth}) — criada pelo bug #365 (worktree dentro de worktree); removível via "git worktree remove"`,
    });
    claimedPathKeys.add(K(nested.path));
  }

  // 1) Worktrees git reais (`git worktree list`), exceto a principal e as `bare`.
  for (const wt of worktrees) {
    if (!wt || !wt.path || wt.bare) continue;
    if (mainKey && K(wt.path) === mainKey) continue; // worktree principal — fora do escopo do GC
    if (nestedPathKeys.has(K(wt.path))) continue; // já classificada como nested acima

    if (path.basename(wt.path) === integrationWorktreeName) {
      items.push({
        kind: KIND.ACTIVE,
        name: integrationWorktreeName,
        path: wt.path,
        branch: wt.branch ?? null,
        registered: false,
        root: rootLabelOf(wt.path),
        reason: 'worktree efêmera de merge de integração em andamento — NUNCA remover automaticamente',
      });
      claimedPathKeys.add(K(wt.path));
      continue;
    }

    const root = rootLabelOf(wt.path);
    if (!root) continue; // worktree fora de worktrees/ e .claude/worktrees — não é responsabilidade deste GC

    claimedPathKeys.add(K(wt.path));

    const branch = wt.branch ?? null;
    const isAgentBranch = !!branch && branch.startsWith(branchPrefix);
    const name = isAgentBranch ? branch.slice(branchPrefix.length) : path.basename(wt.path);
    const isMerged = isAgentBranch && merged.has(branch);
    const registered = isAgentBranch && registryByName.has(name);
    if (isAgentBranch) claimedNames.add(name);

    // Sessão do Claude Code: worktree real sob .claude/worktrees/ com branch
    // fora de agent/* (RAD-007). Sub-classificação (#398):
    //   - CLAUDE_SESSION      — processo vivo OU branch não-mergeada: NUNCA
    //                           prunável (pode ter trabalho não-commitado).
    //   - CLAUDE_SESSION_STALE — branch mergeada E nenhum processo detectado:
    //                           avisável (sugere `git worktree remove`), mas
    //                           NUNCA removido automaticamente (fail-safe: o
    //                           prune apenas avisa, o humano confirma).
    // A detecção de processo é injetada via `isSessionAliveFn` — o caller
    // impuro (`gatherGcInput`) passa `isSessionAlive` de `process-detect.mjs`.
    // Sem o detector (ex.: testes puros), assume viva (compatibilidade).
    // Detecção PREGUIÇOSA: o detector (wmic/ps, até 3s) só é consultado com
    // branch mergeada — único caso em que o resultado muda a classificação.
    if (root === 'claude' && !isAgentBranch) {
      const isMergedBranch = !!branch && merged.has(branch);
      // Short-circuit (#398, review c1 F2): com branch aberta o item é
      // CLAUDE_SESSION independentemente do processo — não pagar o scan.
      const sessionAlive = isMergedBranch && isSessionAliveFn
        ? isSessionAliveFn(wt.path)
        : true;

      if (isMergedBranch && !sessionAlive) {
        items.push({
          kind: KIND.CLAUDE_SESSION_STALE,
          name,
          path: wt.path,
          branch,
          registered: false,
          root,
          // Wording honesto (#398, review c1 F3): detecção ≠ fato ontológico —
          // o detector casa o path contra o argv, não vê cwd (ver flaw
          // `win32-detector-cwd-invisivel` em .prismanage/falhas.md).
          reason: `sessão SDK morta em "${wt.path}" (branch "${branch}" mergeada, nenhum processo Claude detectado com este path no argv) — encerre com: git worktree remove "${wt.path}"`,
        });
      } else {
        // As notas refletem o estado REAL (#398, review c1 F1): nunca afirmar
        // "processo ativo detectado" sem o detector ter rodado e retornado
        // true. Com branch aberta o detector nem é consultado — o motivo de
        // intocável é a própria branch (pode ter trabalho não-commitado).
        const notes = [];
        if (isMergedBranch) notes.push(`branch já absorvida em "${integrationBranch}"`);
        else if (branch) notes.push('branch não mergeada (pode ter trabalho não commitado)');
        else notes.push('HEAD destacado (pode ter trabalho não commitado)');
        if (!isSessionAliveFn) notes.push('detector de processo não fornecido — assumindo viva');
        else if (isMergedBranch && sessionAlive) notes.push('processo ativo detectado');
        items.push({
          kind: KIND.CLAUDE_SESSION,
          name,
          path: wt.path,
          branch,
          registered: false,
          root,
          reason: branch
            ? `sessão do Claude Code em "${wt.path}" (branch "${branch}") — worktree viva, não é resíduo (${notes.join(', ')})`
            : `sessão do Claude Code em "${wt.path}" com HEAD destacado — worktree viva, não é resíduo (${notes.join(', ')})`,
        });
      }
      continue;
    }

    if (isMerged) {
      items.push({
        kind: KIND.STALE,
        name,
        path: wt.path,
        branch,
        registered,
        root,
        reason: `branch "${branch}" já mergeada em "${integrationBranch}" — pode encerrar: prismanage agent sync finish ${name} (ou remove)`,
      });
    } else if (isAgentBranch && registered) {
      items.push({
        kind: KIND.ACTIVE,
        name,
        path: wt.path,
        branch,
        registered: true,
        root,
        reason: 'agente ativo (branch e registro consistentes)',
      });
    } else {
      items.push({
        kind: KIND.ORPHAN_UNTRACKED_WORKTREE,
        name,
        path: wt.path,
        branch,
        registered: false,
        root,
        reason: isAgentBranch
          ? `worktree com branch "${branch}" mas sem entrada no registro (registro zerado ou perdido?) — confira antes de mexer`
          : branch
            ? `worktree git em "${wt.path}" na branch "${branch}" — fora da convenção "${branchPrefix}*" e sem registro (ex.: worktree ad hoc de review não removida)`
            : `worktree git em "${wt.path}" com HEAD destacado — sem registro nem branch de agente`,
      });
    }
  }

  // 2) Diretórios que NÃO são worktrees git reais (dirs vazios ou "dangling").
  const scanBucket = (dirs, rootLabel) => {
    for (const d of dirs) {
      if (!d || !d.path) continue;
      if (claimedPathKeys.has(K(d.path))) continue; // já é uma worktree git real, classificada acima
      const label = ROOT_LABEL[rootLabel];
      if (d.isEmpty) {
        items.push({
          kind: KIND.ORPHAN_EMPTY,
          name: d.name,
          path: d.path,
          branch: null,
          registered: false,
          root: rootLabel,
          reason: `diretório vazio em ${label}/ — não é worktree git (git worktree prune não limpa isto)`,
        });
      } else if (d.hasGitLink) {
        // Tem ".git" (arquivo-gitlink OU pasta de repo) mas NÃO está em `git
        // worktree list`: pode ser uma worktree DESLISTADA cujo working copy
        // ainda tem trabalho não-commitado, OU um repositório git ANINHADO
        // independente. Apagar qualquer um dos dois = PERDA DE DADOS
        // irrecuperável. NUNCA remover automaticamente — fica FORA de
        // PRUNABLE_KINDS (só AVISO; o dono confere e remove à mão se for lixo).
        items.push({
          kind: KIND.ORPHAN_DANGLING_GITLINK,
          name: d.name,
          path: d.path,
          branch: null,
          registered: false,
          root: rootLabel,
          reason: `diretório em ${label}/ tem ".git" mas não aparece em "git worktree list" — pode ser worktree deslistada (com trabalho não-commitado) ou repo git aninhado; NÃO removido automaticamente, confira e apague à mão se for resíduo`,
        });
      } else {
        items.push({
          kind: KIND.ORPHAN_DANGLING,
          name: d.name,
          path: d.path,
          branch: null,
          registered: false,
          root: rootLabel,
          reason: `diretório em ${label}/ com arquivos mas SEM ".git"/branch — cópia órfã (não é worktree git válida)`,
        });
      }
    }
  };
  scanBucket(worktreeDirs, 'worktrees');
  scanBucket(claudeDirs, 'claude');

  // 3) Entradas do registro sem worktree git correspondente (fantasmas).
  for (const [name, meta] of registryByName) {
    if (claimedNames.has(name)) continue;
    const metaKey = meta && meta.path ? K(meta.path) : null;
    const existing = metaKey ? items.find((it) => it.name === name && K(it.path) === metaKey) : undefined;
    if (existing) {
      existing.registered = true;
      existing.reason += ` — e o registro ainda referencia este caminho (entrada fantasma; rode "prismanage agent sync remove ${name}" ou limpe o registro manualmente)`;
      continue;
    }
    items.push({
      kind: KIND.ORPHAN_REGISTRY,
      name,
      path: meta?.path ?? null,
      branch: meta?.branch ?? null,
      registered: true,
      root: null,
      reason: `registro tem "${name}"${meta?.path ? ` (${meta.path})` : ''} mas não há worktree git correspondente — entrada fantasma no registro`,
    });
  }

  items.sort((a, b) => a.name.localeCompare(b.name) || a.kind.localeCompare(b.kind));

  const summary = items.reduce((acc, it) => {
    acc[it.kind] = (acc[it.kind] ?? 0) + 1;
    return acc;
  }, /** @type {Record<string, number>} */ ({}));

  return { items, summary };
}

/** True se `item.kind` é um dos kinds que `agent sync prune` pode apagar sozinho (resíduo de fs puro). */
export function isPrunable(item) {
  return PRUNABLE_KINDS.includes(item?.kind);
}

/**
 * Detecta worktrees aninhadas dentro de outras worktrees (bug #365).
 * Uma worktree é "aninhada" quando seu path está dentro de outra worktree
 * (ex.: `worktrees/ide/worktrees/<nome>` está dentro de `worktrees/ide/`).
 *
 * PURA: recebe a lista de worktrees git já coletadas e identifica quais são
 * aninhadas. O scan recursivo do filesystem (até maxDepth níveis) é feito
 * externamente pelo caller impuro (ver `gatherGcInput` em `worktree.mjs`).
 *
 * @param {GitWorktree[]} worktrees - lista de worktrees git (de `git worktree list`)
 * @param {string} mainPath - path da worktree principal (excluída da análise)
 * @param {Object} [options]
 * @param {number} [options.maxDepth=3] - profundidade máxima de aninhamento
 * @returns {Array<{ kind: 'orphan-nested-worktree', path: string, depth: number, parentPath: string|null }>}
 */
export function findNestedWorktrees(worktrees = [], mainPath = null, options = {}) {
  const { maxDepth = 3 } = options;
  const results = [];
  const mainKey = path.resolve(mainPath || '');

  // Filtra worktrees válidas (exclui a principal)
  const validWorktrees = worktrees.filter((wt) => {
    if (!wt || !wt.path || wt.bare) return false;
    const wtPath = path.resolve(wt.path);
    if (mainKey && wtPath === mainKey) return false;
    return true;
  });

  // Para cada worktree, verifica se está aninhada dentro de OUTRA worktree
  // (não dentro da worktree principal)
  for (const wt of validWorktrees) {
    const wtPath = path.resolve(wt.path);

    // Busca o "pai" mais próximo: outra worktree que contenha esta
    let depth = 0;
    let parentPath = null;

    for (const other of validWorktrees) {
      if (other === wt) continue;

      const otherPath = path.resolve(other.path);

      // Pula a worktree principal como potencial pai
      if (mainKey && otherPath === mainKey) continue;

      // Verifica se wt está dentro de other
      if (wtPath.startsWith(otherPath + path.sep)) {
        // Calcula profundidade: quantos segmentos após o ancestral
        const relative = wtPath.slice(otherPath.length + 1);
        const segments = relative.split(path.sep).length;

        // Só conta se a profundidade está dentro do limite
        if (segments <= maxDepth && (depth === 0 || segments < depth)) {
          depth = segments;
          parentPath = other.path;
        }
      }
    }

    // Se encontrou um ancestral (que não é a worktree principal), é aninhada
    if (depth > 0) {
      results.push({
        kind: KIND.ORPHAN_NESTED_WORKTREE,
        path: wt.path,
        depth,
        parentPath,
      });
    }
  }

  return results;
}
