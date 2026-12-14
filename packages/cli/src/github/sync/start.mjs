/**
 * github/sync/start.mjs — Converte DraftIssue em Issue real e inicia branch
 *
 * Comando: senescal github sync start <substring-do-titulo>
 *
 * Fluxo:
 *   1. Encontra DraftIssue pelo título
 *   2. Cria Issue real no repo
 *   3. Adiciona issue ao projeto
 *   4. Move para "In Progress"
 *   5. Seta Type e Start Date
 *   6. Cria branch <type>/issue-<N>
 */

import { writeFileSync, unlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

import {
  requireToken,
  findDraftIssue,
  ensureProjectItemForIssue,
  findIssueWithMetadata,
  resolveIssueRef,
  setPipelineState,
  moveToStatus,
  setDate,
  setType,
} from '../lib/github.mjs';

import { IN_FLIGHT } from '../lib/playbook.mjs';

import { requireOpenIssue } from '../lib/plugin-kit.mjs';

import { inferType } from '../lib/text.mjs';

import { STATUS_OPTIONS, START_DATE_FIELD_ID, REQUIRE_MILESTONE, TYPE_OPTIONS, PROJECT_NUMBER } from '../lib/config.mjs';
import { ghCli, git } from '../lib/sh.mjs';
import { findWorktreeForBranch, listWorktrees, git as sharedGit } from '../../lib/git.mjs';
import { getActiveMilestone, setIssueMilestone } from '../lib/milestones.mjs';
import { assertNonEmpty } from '../../lib/validation.mjs';
import { requireDetachedMain, buildIssueWorktreeName, parseIssueWorktreeName, worktreePath } from '../../agent/lib/worktree.mjs';
import { provisionWorktree } from '../../agent/lib/provision.mjs';
import { detectIssueSwitch, recordActiveIssue } from '../lib/issue-switch.mjs';

/**
 * Verifica se uma issue já está em andamento em outra worktree (lease-aware).
 * Pura — testável sem rede.
 * @param {{ pipelineState: string|null, worktree: { path: string }|null, force: boolean }} args
 * @returns {{ ok: false, message: string, fix_hint: string }|null}
 */
export function checkLeaseConflict({ pipelineState, worktree, force }) {
  if (force) return null;
  if (!IN_FLIGHT.has(pipelineState)) return null;
  if (!worktree) return null;
  return {
    ok: false,
    message: `Issue já está em andamento (pipeline:${pipelineState}) na worktree ${worktree.path}`,
    fix_hint: `Reutilize a worktree existente ou rode com --force para ignorar o lease`,
  };
}

/**
 * INVARIANTE: modo 'worktree' SEMPRE exige isMain === true.
 * Se isMain é false, provision calcularia paths relativos à worktree
 * atual (não à raiz) — criando worktrees aninhadas (bug #365).
 *
 * 'worktree' quando cwd é o dir PRINCIPAL e --here não foi passado; senão 'in-place'.
 * @param {{ isMain: boolean, hereFlag: boolean }} args
 * @returns {'worktree'|'in-place'}
 */
/**
 * Número da issue a partir de um nome de diretório/branch sob QUALQUER naming
 * em uso: novo `i<N>[-slug]`, legacy `issue-<N>` (puro ou com sufixo
 * `issue-<N>-<sufixo>`, com ou sem prefixo `<tipo>/`/`agent/`). Pura.
 * @param {string|null|undefined} value
 * @returns {number|null}
 */
export function issueNumberFromNameOrBranch(value) {
  if (!value) return null;
  const base = String(value).trim().split('/').pop() ?? '';
  if (!base) return null;
  const parsed = parseIssueWorktreeName(base) ?? parseIssueWorktreeName(base.toLowerCase());
  if (parsed !== null) return parsed;
  const m = base.match(/^issue-(\d+)(?:[-_].+)?$/i);
  return m ? Number(m[1]) : null;
}

/**
 * Uma worktree (real de `git worktree list` ou fake de teste) pertence à
 * issue? Casa pelo basename do diretório OU pela branch — assim o naming
 * alternativo (`agent sync start`: worktree `issue-<N>`/branch
 * `agent/issue-<N>`) e o slug de um título já EDITADO não escapam do lease
 * nem geram worktree duplicada. Pura.
 * @param {{ path?: string, branch?: string|null }} wt
 * @param {number} issueNumber
 * @returns {boolean}
 */
export function worktreeMatchesIssue(wt, issueNumber) {
  if (!wt || !issueNumber) return false;
  const dirName = wt.path ? String(wt.path).split(/[\\/]/).pop() : null;
  if (issueNumberFromNameOrBranch(dirName) === issueNumber) return true;
  return issueNumberFromNameOrBranch(wt.branch) === issueNumber;
}

/**
 * Primeira worktree da lista que pertence à issue (pura sobre a lista).
 * @param {Array<{ path: string, branch?: string|null }>} worktrees
 * @param {number} issueNumber
 * @returns {{ path: string, branch?: string|null }|null}
 */
export function findIssueWorktreeIn(worktrees, issueNumber) {
  for (const wt of worktrees ?? []) {
    if (worktreeMatchesIssue(wt, issueNumber)) return wt;
  }
  return null;
}

/**
 * Worktree da issue (qualquer naming) no repo — versão git de
 * `findIssueWorktreeIn`. Inclui a PRINCIPAL na busca: quem chama decide se
 * ela conta como candidata (outra sessão) ou como o próprio cwd (resume).
 * @param {string} repoRoot
 * @param {number} issueNumber
 */
export function findWorktreeForIssue(repoRoot, issueNumber) {
  return findIssueWorktreeIn(listWorktrees(repoRoot), issueNumber);
}

/**
 * Nome de branch/worktree do `sync start`: `buildIssueWorktreeName` sem o
 * hífen final que a truncagem em 40 chars pode produzir — `i<N>-<slug>-`
 * NÃO é reconhecido por `parseIssueWorktreeName` (exige algo após o `-`) e
 * quebraria pr/done/lease. Pura.
 * @param {number} issueNumber
 * @param {string} [title]
 * @returns {string}
 */
export function buildStartBranchName(issueNumber, title) {
  const cleaned = buildIssueWorktreeName(issueNumber, title).replace(/-+$/, '');
  return cleaned || `i${issueNumber}`;
}

export function resolveStartMode({ isMain, hereFlag }) {
  return isMain && !hereFlag ? 'worktree' : 'in-place';
}

/**
 * Nome determinístico da worktree de uma issue.
 *
 * Atalho para `buildIssueWorktreeName(issueNumber)` sem título (fallback `i<N>`).
 * Mantido como alias para compat — chamadas novas devem usar `buildIssueWorktreeName`
 * diretamente (que recebe o título e gera o slug `i<N>-<slug>`).
 * @param {number} issueNumber
 * @returns {string}
 */
export function issueWorktreeName(issueNumber) {
  return buildIssueWorktreeName(issueNumber);
}

/**
 * Estabelece a branch da issue conforme o modo detectado (worktree-first vs in-place).
 * Fonte ÚNICA da criação de branch do sync start (DRY) — consumida pelos modos
 * NUMÉRICO e DRAFT. Worktree-first: reusa worktree existente da branch OU provisiona
 * uma isolada (issueWorktreeName). In-place: reusa worktree existente OU faz
 * checkout -b no dir principal (fallback: checkout se a branch já existe).
 * @param {object} ctx
 * @param {{ mode:'worktree'|'in-place', branch:string, issueNumber:number, issueTitle:string, repoRoot:string }} args
 * @returns {Promise<{ ok:true, worktreePath:string|null } | { ok:false, message:string, fix_hint?:string }>}
 */
export async function establishBranch(ctx, { mode, branch, issueNumber, issueTitle, repoRoot }) {
  const { log } = ctx;
  // Candidata a reuso: branch EXATA com checkout ou qualquer worktree da
  // MESMA issue sob naming alternativo (legacy `issue-<N>`, `agent/issue-<N>`,
  // slug de título já editado). Sem o 2º casamento, um `agent sync start`
  // prévio (ou um título editado entre sessões) gerava worktree duplicada.
  const candidate = findWorktreeForBranch(repoRoot, branch)
    ?? findWorktreeForIssue(repoRoot, issueNumber);
  if (candidate && resolve(candidate.path) !== resolve(repoRoot)) {
    if (mode === 'in-place') {
      // --here (ou já dentro de outra worktree) NÃO rouba a worktree alheia:
      // reusar em silêncio deixava o chamador no dir errado, fora da branch.
      return {
        ok: false,
        message: `A issue #${issueNumber} já está com checkout em ${candidate.path} — o modo in-place (--here) não trabalha fora dessa worktree`,
        fix_hint: `Implemente em ${candidate.path} ou remova aquela worktree antes de usar --here`,
      };
    }
    log.info(`Issue #${issueNumber} já está na worktree ${candidate.path} — reusando (sem novo checkout).`);
    return { ok: true, worktreePath: candidate.path };
  }
  if (mode === 'worktree') {
    if (candidate) {
      // Só a principal (cwd do modo worktree) segura a branch: estado
      // in-place prévio. Provisionar aqui falharia no `worktree add -b`
      // (branch já existe) com erro críptico do git.
      return {
        ok: false,
        message: `Branch da issue #${issueNumber} já está com checkout no diretório principal (${candidate.path})`,
        fix_hint: 'Use --here para continuar in-place, ou saia dessa branch no dir principal e rode de novo',
      };
    }
    const name = buildStartBranchName(issueNumber, issueTitle);
    // Estado parcial "só a branch": retoma criando a worktree ANEXADA à
    // branch existente, em vez de deixar o `worktree add -b` do provision
    // morrer com "branch already exists".
    const branchExistsLocal = sharedGit(
      ['show-ref', '--verify', '--quiet', `refs/heads/${branch}`],
      { cwd: repoRoot, allowFail: true },
    ).ok;
    if (branchExistsLocal) {
      let wtPath;
      try {
        wtPath = worktreePath(ctx, name);
      } catch (err) {
        return { ok: false, message: err.message, fix_hint: 'Use um título que gere um nome de worktree simples (sem /, .. ou caminho).' };
      }
      const add = sharedGit(['worktree', 'add', wtPath, branch], { cwd: repoRoot, allowFail: true });
      if (!add.ok) {
        return {
          ok: false,
          message: `Falha ao retomar a branch existente ${branch} em ${wtPath}: ${add.stderr || add.stdout}`,
          fix_hint: 'Confira a branch (git show-ref) ou remova a pasta de destino se ela for resíduo vazio',
        };
      }
      log.warn(`Branch ${branch} já existia sem worktree — worktree retomada em ${wtPath} (sem .agent-owner novo; um commit pode exigir novo claim de sessão)`);
      return { ok: true, worktreePath: wtPath };
    }
    const provisionResult = await provisionWorktree(ctx, {
      name,
      branch,
      task: issueTitle,
      noEnv: false,
      noNodeModules: false,
      install: false,
    });
    if (!provisionResult.ok) {
      return {
        ok: false,
        message: provisionResult.message,
        fix_hint: provisionResult.fix_hint || 'Corrija o erro ou use --here para forçar o modo in-place',
      };
    }
    log.info(`Worktree criada em ${provisionResult.path}`);
    return { ok: true, worktreePath: provisionResult.path };
  }
  // in-place (comportamento original). Falha de checkout vira {ok:false} —
  // nunca exceção crua fora do shape do plugin.
  log.info(`Criando branch: ${branch}`);
  try {
    try {
      git(['checkout', '-b', branch], { cwd: repoRoot });
    } catch {
      log.warn(`Branch ${branch} já existe, fazendo checkout`);
      git(['checkout', branch], { cwd: repoRoot });
    }
  } catch (err) {
    return {
      ok: false,
      message: `Falha ao criar/fazer checkout da branch ${branch}: ${err.message}`,
      fix_hint: 'Confira se o nome é válido, se a branch já está checked-out em outra worktree ou se há mudanças não-commitadas conflitantes',
    };
  }
  return { ok: true, worktreePath: null };
}

export default {
  name: 'github-sync-start',
  description: 'Inicia trabalho: draft (título) vira issue real, ou issue existente (#N) ganha branch + estado',
  when: ['manual'],
  supports_dry_run: true,
  usage: [
    'senescal github sync start "<substring do draft>"   # converte DraftIssue do board',
    'senescal github sync start 15                        # issue EXISTENTE: branch + pipeline:implementing',
  ],

  async run(ctx) {
    const { log, paths, args } = ctx;
    const { dryRun } = args;
    const force = args.flags?.force === true;

    const titleQuery = args.positional[0];
    if (!titleQuery) {
      return {
        ok: false,
        message: 'Argumento obrigatório: substring do título do draft issue',
        fix_hint: 'Uso: senescal github sync start <substring-do-titulo>',
      };
    }

    // Verifica autenticação antes de qualquer operação
    const auth = requireToken();
    if (!auth.ok) {
      return {
        ok: false,
        message: auth.error,
        fix_hint: 'Execute: gh auth login',
      };
    }

    const repoRoot = paths.root;

    // ── Detecta modo de start (worktree-first vs in-place) ─────────────────────
    const wts = listWorktrees(paths.root);
    const isMain = wts.length > 0 && resolve(wts[0].path) === resolve(repoRoot);
    const hereFlag = args.flags?.here === true;
    const mode = resolveStartMode({ isMain, hereFlag });
    if (mode === 'worktree' && !isMain) {
      return { ok: false, message: 'Invariant violation: worktree mode requires isMain=true', fix_hint: 'Use --here para execução in-place ou verifique o contexto de execução' };
    }

    // Gate opt-in: REQUIRE_MILESTONE bloqueia se não houver milestone ativo
    if (REQUIRE_MILESTONE) {
      const active = getActiveMilestone();
      if (!active) {
        return {
          ok: false,
          message: 'REQUIRE_MILESTONE=true mas nenhum milestone ativo encontrado',
          fix_hint: 'Crie e ative um milestone: senescal github sync milestone <nome>',
        };
      }
    }

    // ── Gate master-fixo: depende do modo ─────────────────────────────────────
    // Worktree-first (mode='worktree'): NÃO aplica requireDetachedMain porque
    // `git worktree add` não toca o HEAD do dir principal — worktree isolada
    // é dona da própria árvore. In-place (mode='in-place'): aplica o gate normalmente.
    if (mode === 'in-place') {
      const detachedGate = requireDetachedMain(ctx, { force });
      if (detachedGate) {
        return detachedGate;
      }
    }

    // ── Modo issue EXISTENTE: referência numérica (#15 / 15) ─────────────────
    // Fluxo do pipeline playbook: a issue já existe (criada pelo spec-planner);
    // aqui só derivamos a branch determinística e marcamos o estado. Operações
    // de board são best-effort — issue fora do Projects não bloqueia o início.
    if (/^#?\d+$/.test(String(titleQuery).trim())) {
      let issue;
      try {
        issue = resolveIssueRef(titleQuery);
      } catch (err) {
        return { ok: false, message: err.message, fix_hint: 'Confirme o número da issue no repositório' };
      }

      // ─── Detecção de troca de issue (TG-02, #175): aviso barulhento, nunca
      // bloqueia — o update de active_issue só acontece na execução real (abaixo).
      // O aviso também entra no payload (issue_switch_warning) para valer em
      // --json, onde log.warn é suprimido (review c1, W3). ─
      const switchWarning = detectIssueSwitch(ctx, issue.number);
      if (switchWarning) log.warn(switchWarning);

      let meta;
      try {
        meta = findIssueWithMetadata(issue.number);
      } catch (err) {
        return { ok: false, message: err.message, fix_hint: 'Confirme o número da issue no repositório' };
      }

      // Gate de state canônico (SFF-003): não inicia issue CLOSED no modo numérico.
      const closed = requireOpenIssue({ number: issue.number, state: meta.state }, 'sync start');
      if (closed.fail) return closed.fail;

      if (REQUIRE_MILESTONE && !meta.milestone) {
        return {
          ok: false,
          message: `Issue #${issue.number} não tem milestone (REQUIRE_MILESTONE=true)`,
          fix_hint: `Atribua: senescal github make issue --milestone <n> (ou gh issue edit ${issue.number} --milestone "<título>")`,
        };
      }

      // #327: branch usa a nomenclatura nova `i<N>-<slug>` (mesmo nome da worktree).
      // O prefixo `feat/`/`refactor/` foi abandonado — o slug do título já identifica
      // o tipo de trabalho e encurta a branch (ex.: `i305-multi-editor`).
      const branch = buildStartBranchName(issue.number, issue.title);

      // Lease-aware: recusa iniciar issue que já está em andamento em outra worktree.
      // A busca é por ISSUE (qualquer naming — legacy/agent/slug antigo), não
      // só pela branch exata; a worktree do PRÓPRIO cwd (path === repoRoot)
      // é resume, não outra sessão, e não bloqueia.
      const current = meta.pipelineState;
      const issueWt = findWorktreeForIssue(repoRoot, issue.number);
      const wt = issueWt && resolve(issueWt.path) !== resolve(repoRoot) ? issueWt : null;
      const leaseConflict = checkLeaseConflict({ pipelineState: current, worktree: wt, force });
      if (leaseConflict) {
        return leaseConflict;
      }

      if (dryRun) {
        const wtName = branch;
        const modeDetail = mode === 'worktree'
          ? `Worktree: worktrees/${wtName} (criar worktree isolada)`
          : `Branch: ${branch} (criar ou checkout no dir principal)`;

        return {
          ok: true,
          dry_run: true,
          message: `[dry-run] Iniciaria a issue existente #${issue.number}`,
          issue_switch_warning: switchWarning,
          details: [
            `Issue: #${issue.number} — ${issue.title}`,
            modeDetail,
            'Label: pipeline:implementing (exclusiva)',
            issue.itemId ? 'Board: mover para In Progress' : 'Board: issue fora do Projects — pulado',
            ...(switchWarning ? [switchWarning] : []),
          ],
        };
      }

      // ── Worktree-first vs in-place (fonte única: establishBranch) ─────────────
      const established = await establishBranch(ctx, {
        mode, branch, issueNumber: issue.number, issueTitle: issue.title, repoRoot,
      });
      if (!established.ok) {
        return { ok: false, message: established.message, fix_hint: established.fix_hint };
      }

      log.info('Marcando estado: pipeline:implementing');
      try {
        setPipelineState(issue.number, 'implementing');
      } catch (err) {
        log.warn(`Não foi possível setar a label de estado: ${err.message}`);
      }
      recordActiveIssue(ctx, issue.number);

      if (issue.itemId) {
        try {
          await moveToStatus(issue.itemId, STATUS_OPTIONS.in_progress);
          log.info('Board: In Progress');
        } catch (err) {
          log.warn(`Board não atualizado (best-effort): ${err.message}`);
        }
      } else {
        log.info('Issue fora do Projects — board pulado (best-effort)');
      }

      return {
        ok: true,
        message: `Issue #${issue.number} iniciada — branch ${branch}`,
        issue_number: issue.number,
        issue_url: issue.url,
        branch,
        issue_switch_warning: switchWarning,
        details: [
          `Issue: #${issue.number} — ${issue.title}`,
          `Branch: ${branch}`,
          `Milestone: ${meta.milestone ? `#${meta.milestone.number} "${meta.milestone.title}"` : '—'}`,
          ...(switchWarning ? [switchWarning] : []),
        ],
        next_command: (() => {
          const wt = findWorktreeForIssue(repoRoot, issue.number);
          const impl = `Agent(github-implementor) com o body da #${issue.number} → senescal github check gates ${issue.number}`;
          return wt && resolve(wt.path) !== resolve(repoRoot)
            ? `A branch ${branch} está com checkout na worktree ${wt.path} — implemente LÁ (cwd nessa worktree), sem git checkout em outro dir. ${impl}`
            : impl;
        })(),
      };
    }

    // ── Modo draft (comportamento original) ──────────────────────────────────
    // 1. Encontrar draft issue
    log.info(`Buscando draft issue: "${titleQuery}"`);
    let draft;
    try {
      draft = findDraftIssue(titleQuery);
    } catch (err) {
      return { ok: false, message: err.message, fix_hint: 'Verifique o título no GitHub Projects (para issue existente, use o número: sync start 15)' };
    }
    log.info(`Encontrado: "${draft.title}"`);

    const titleCheck = assertNonEmpty(draft.title, 'draft title');
    if (!titleCheck.ok) return { ok: false, message: titleCheck.message };

    const bodyCheck = assertNonEmpty(draft.body, 'draft body');
    if (!bodyCheck.ok) {
      return {
        ok: false,
        message: bodyCheck.message,
        fix_hint: 'Preencha a descrição do draft issue no GitHub Projects antes de iniciar',
      };
    }

    const today = new Date().toISOString().split('T')[0];

    // Modo dry-run: descreve as ações sem executar
    if (dryRun) {
      log.warn('Modo --dry-run: nenhuma ação executada');
      return {
        ok: true,
        dry_run: true,
        message: `4 ações seriam executadas para "${draft.title}"`,
        details: [
          `Criar issue real: "${draft.title}"`,
          `Adicionar ao projeto #${PROJECT_NUMBER}`,
          `Mover para "In Progress", setar Type e Start Date (${today})`,
          mode === 'worktree'
            ? `Worktree isolada: worktrees/i<N>-<slug> (apos criar issue) — implemente LÁ`
            : `Criar branch: i<N>-<slug> (apos criar issue)`,
        ],
      };
    }

    // 2. Criar issue real
    log.info('Criando issue real no repo...');
    const issueBody = draft.body || '(sem descrição)';
    const tmpFile = join(tmpdir(), `issue-body-${Date.now()}.md`);
    writeFileSync(tmpFile, issueBody, 'utf-8');

    let issueUrl;
    try {
      issueUrl = ghCli(['issue', 'create', '--title', draft.title, '--body-file', tmpFile], { cwd: repoRoot });
    } finally {
      try { unlinkSync(tmpFile); } catch { /* ignorar */ }
    }

    const issueNumber = issueUrl.match(/\/issues\/(\d+)$/)?.[1];
    if (!issueNumber) {
      return { ok: false, message: `Falha ao criar issue. URL retornada: ${issueUrl}` };
    }
    log.info(`Issue #${issueNumber} criada: ${issueUrl}`);

    // ─── Detecção de troca de issue (TG-02, #175 — review c1, W4): o modo
    // draft também inicia issue+branch; sem detectar/registrar aqui o
    // active_issue ficaria stale e o próximo aviso compararia com a issue
    // errada. Detecção contra a issue ativa anterior; registro imediato (este
    // ponto já é execução real — o dry-run retornou acima). ─
    const switchWarning = detectIssueSwitch(ctx, Number(issueNumber));
    if (switchWarning) log.warn(switchWarning);
    recordActiveIssue(ctx, Number(issueNumber));

    // #327: branch usa a nomenclatura nova `i<N>-<slug>` (mesmo nome da worktree).
    const branchName = buildStartBranchName(Number(issueNumber), draft.title);

    // 2b. Atribuir milestone ativo se existir
    const activeMilestone = getActiveMilestone();
    if (activeMilestone) {
      log.info(`Atribuindo milestone ativo #${activeMilestone.number} "${activeMilestone.title}"...`);
      try {
        setIssueMilestone(Number(issueNumber), activeMilestone.number);
      } catch (err) {
        log.warn(`Não foi possível atribuir milestone: ${err.message}`);
      }
    }

    // 3+4+5. Garantir issue no board via caminho reverso (1 query) + add se necessário
    // ensureProjectItemForIssue usa repository.issue(N).projectItems — sem paginar
    // o board inteiro e sem retry de propagação (caminho repo, não board).
    log.info('Garantindo issue no projeto...');
    let issueData;
    try {
      issueData = await ensureProjectItemForIssue(Number(issueNumber));
    } catch (err) {
      return { ok: false, message: `Issue criada mas não pôde ser adicionada ao projeto: ${err.message}`, fix_hint: 'Adicione manualmente ao projeto e mova para In Progress' };
    }

    const itemId = issueData.itemId;

    log.info('Movendo para "In Progress"...');
    await moveToStatus(itemId, STATUS_OPTIONS.in_progress);

    // 6. Setar Type (se o projeto tiver o campo configurado)
    if (Object.keys(TYPE_OPTIONS).length > 0) {
      const typeOptionId = inferType(draft.title, TYPE_OPTIONS);
      if (typeOptionId) {
        log.info('Preenchendo Type...');
        await setType(itemId, typeOptionId);
      }
    } else {
      log.info('Campo Type não configurado no GitHub Project — pulado');
    }

    // 7. Setar Start Date
    await setDate(itemId, START_DATE_FIELD_ID, today);

    // 8. Estabelecer a branch conforme o modo (worktree-first vs in-place) —
    //    MESMA lógica do caminho numérico (establishBranch). Corrige o vazamento
    //    do invariante worktree-first no modo draft.
    const established = await establishBranch(ctx, {
      mode, branch: branchName, issueNumber: Number(issueNumber), issueTitle: draft.title, repoRoot,
    });
    if (!established.ok) {
      return { ok: false, message: established.message, fix_hint: established.fix_hint };
    }

    const milestoneDetail = activeMilestone
      ? `Milestone: #${activeMilestone.number} "${activeMilestone.title}"`
      : null;

    return {
      ok: true,
      message: `Task iniciada: #${issueNumber} — branch ${branchName}`,
      // Campos estruturados (preservados pelo runner) — consumidores não devem
      // parsear `message`/`details` por regex. Ver workflow senescal-task.mjs.
      issue_number: Number(issueNumber),
      issue_url: issueUrl,
      branch: branchName,
      issue_switch_warning: switchWarning,
      details: [
        `Issue: #${issueNumber} — ${issueUrl}`,
        `Branch: ${branchName}`,
        `Status: In Progress`,
        milestoneDetail,
        switchWarning,
        established.worktreePath ? `Worktree isolada: ${established.worktreePath} — implemente LÁ (cwd nessa worktree)` : null,
        `Próximo: Implementar, commitar, depois rode: senescal github sync pr <titulo>`,
      ].filter(Boolean),
    };
  },
};
