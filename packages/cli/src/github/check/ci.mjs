/**
 * github/check/ci.mjs — Resume o último run de CI da branch atual
 *
 * Comando: senescal github check ci
 *
 * Fecha o hole `ci-logs-sem-comando`: diagnosticar falha de CI exigia
 * `gh run view --log-failed` cru. Este comando resume via REST (zero spawn)
 * o run mais recente da branch atual — conclusão, jobs falhados e steps
 * falhados nomeados, sem logs completos (o log completo fica na html_url).
 *
 * Read-only — não modifica nada.
 */

import { requireToken } from '../lib/github.mjs';
import { repoPath } from '../lib/config.mjs';
import { getCurrentBranch } from '../lib/sh.mjs';
import { execRESTAsync } from '../lib/transport/graphql.mjs';

/**
 * Formata a duração entre created_at/updated_at (`Ns` ou `Nm Ss`).
 * Datas inválidas/ausentes ou duração negativa → null (omitir da linha 1).
 * @param {string} [createdAt]
 * @param {string} [updatedAt]
 * @returns {string|null}
 */
function formatDuration(createdAt, updatedAt) {
  const start = new Date(createdAt).getTime();
  const end = new Date(updatedAt).getTime();
  if (!Number.isFinite(start) || !Number.isFinite(end)) return null;
  if (end < start) return null; // ms crus — antes do round (diff sub-segundo negativo não vira `0s`)
  const totalSeconds = Math.round((end - start) / 1000);
  if (totalSeconds < 60) return `${totalSeconds}s`;
  return `${Math.floor(totalSeconds / 60)}m ${totalSeconds % 60}s`;
}

/**
 * Monta as linhas do resumo do run (lógica pura, testável sem rede).
 * Linha 1: `CI <conclusion??status> <name> · <head_branch>` (+ duração quando
 * derivável). Por job falhado: nome + steps falhados. Linha final: html_url.
 * Run null/undefined → [].
 * @param {{name:string, head_branch:string, conclusion:string|null, status:string, created_at:string, updated_at:string, html_url:string}|null|undefined} run
 * @param {Array<{name:string, conclusion:string, steps:Array<{name:string, conclusion:string}>}>} [jobs]
 * @returns {string[]}
 */
export function buildCiLines(run, jobs = []) {
  if (!run) return [];

  const state = run.conclusion ?? run.status;
  const duration = formatDuration(run.created_at, run.updated_at);
  const durationSuffix = duration ? ` · ${duration}` : '';
  const lines = [`CI ${state} ${run.name || '—'} · ${run.head_branch || '—'}${durationSuffix}`];

  for (const job of jobs ?? []) {
    if (job?.conclusion !== 'failure') continue;
    lines.push(`  job ${job.name || '—'} — falhou`);
    const failedSteps = (job.steps ?? [])
      .filter((s) => s?.conclusion === 'failure' && s?.name)
      .map((s) => s.name);
    if (failedSteps.length > 0) {
      lines.push(`    steps: ${failedSteps.join(', ')}`);
    }
  }

  if (run.html_url) lines.push(run.html_url);
  return lines;
}

/**
 * Extrai a lista do envelope REST embrulhado por execRESTAsync
 * (`data[0].<key>` quando objeto-envelopado; senão o próprio array) —
 * mesmo unwrap do trecho de CI em check/context.mjs.
 */
function unwrapEnvelope(data, key) {
  if (Array.isArray(data) && data[0]?.[key]) return data[0][key];
  return Array.isArray(data) ? data : [];
}

export default {
  name: 'github-check-ci',
  description: 'Resume o último run de CI da branch atual (conclusão, jobs/steps falhados)',
  severity: 'warn',
  when: ['manual'],
  supports_dry_run: false, // read-only — dry-run não se aplica

  async run({ log, paths }) {
    const auth = requireToken();
    if (!auth.ok) {
      return { ok: false, message: auth.error, fix_hint: 'Execute: gh auth login' };
    }

    const branch = getCurrentBranch(paths.root);
    if (!branch || branch.trim() === '' || branch === 'HEAD') {
      return {
        ok: false,
        message: 'sem branch determinável (HEAD detached) — rode numa worktree com branch',
        fix_hint: 'Entre na worktree da issue (branch feat/fix/issue-N) e rode de novo',
      };
    }

    log.info('Consultando CI...');

    let run;
    let jobs = [];
    try {
      const data = await execRESTAsync(
        `${repoPath('actions', 'runs')}?branch=${encodeURIComponent(branch)}&per_page=5`,
        { paginate: false },
      );
      run = unwrapEnvelope(data, 'workflow_runs')[0] ?? null;
      if (!run) {
        return {
          ok: false,
          message: `Nenhum run de CI na branch ${branch}`,
          fix_hint: `Faça push na branch ${branch} para disparar o CI`,
        };
      }

      if (run.conclusion === 'failure') {
        const jobsData = await execRESTAsync(
          `${repoPath('actions', 'runs', run.id, 'jobs')}?filter=latest&per_page=100`,
          { paginate: false },
        );
        jobs = unwrapEnvelope(jobsData, 'jobs');
      }
    } catch (err) {
      return {
        ok: false,
        message: `Falha ao consultar CI: ${err.message}`,
        fix_hint: 'Verifique autenticação: gh auth status',
      };
    }

    const message = run.conclusion === 'failure'
      ? `CI falhou na branch ${branch} (ver details)`
      : run.conclusion === 'success'
        ? `CI ok na branch ${branch}`
        : !run.conclusion
          ? `CI rodando na branch ${branch}`
          : `CI ${run.conclusion} na branch ${branch}`;

    return {
      ok: run.conclusion !== 'failure',
      message,
      details: buildCiLines(run, jobs),
    };
  },
};
