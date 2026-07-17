/**
 * github/lib/plugin-kit.mjs — Camada de casos de uso dos plugins (DRY)
 *
 * Todo plugin do domínio github repetia o mesmo prólogo: gate de auth,
 * resolução de milestone (--milestone ou ativo), resolução de issue por
 * referência e os shapes de resultado. Este kit extrai esses casos de uso:
 * plugin novo = só a lógica própria dele.
 *
 * Contrato: helpers retornam `{ fail: {...} }` OU `{ <valor> }` — o plugin
 * faz early-return de `fail` sem re-montar mensagens.
 *
 * Camada 3.5: plugins → plugin-kit → github.mjs (facade) → queries/mutations.
 */

import { requireToken, resolveIssueRef, findIssueWithMetadata } from './github.mjs';
import { getActiveMilestone } from './milestones.mjs';

// ─── result builders ─────────────────────────────────────────────────────────

/** Resultado de falha padronizado. */
export const fail = (message, fix_hint = null, extra = {}) => ({ ok: false, message, fix_hint, ...extra });

/** Resultado de sucesso padronizado. */
export const succeed = (message, extra = {}) => ({ ok: true, message, ...extra });

// ─── gates de pré-condição ───────────────────────────────────────────────────

/**
 * Gate de autenticação gh. Uso:
 *   const auth = requireAuth(); if (auth.fail) return auth.fail;
 */
export function requireAuth() {
  const auth = requireToken();
  if (!auth.ok) return { fail: fail(auth.error, 'Execute: gh auth login') };
  return {};
}

/**
 * Resolve o milestone alvo: flag `--milestone <n>` ou o ativo local.
 * Uso: const ms = resolveMilestoneArg(args); if (ms.fail) return ms.fail;
 *
 * @returns {{ number?: number, title?: string|null, fail?: object }}
 */
export function resolveMilestoneArg(args, { flagName = 'milestone', usageHint = 'prismanage github <cmd> --milestone <n>' } = {}) {
  const flag = args.flags?.[flagName];
  if (flag != null && flag !== true) return { number: Number(flag), title: null };

  const active = getActiveMilestone();
  if (!active) {
    return {
      fail: fail(
        `Nenhum milestone ativo e --${flagName} não informado`,
        `${usageHint} (ou ative um: prismanage github sync milestone-activate)`,
      ),
    };
  }
  return { number: active.number, title: active.title };
}

/**
 * Resolve uma issue a partir do primeiro argumento posicional (número ou título).
 * Uso: const res = requireIssueArg(args, 'check gates'); if (res.fail) return res.fail;
 *
 * @param {{ withBody?: boolean }} [opts] — withBody anexa `meta` (body, labels, milestone)
 * @returns {{ issue?: object, meta?: object, fail?: object }}
 */
export function requireIssueArg(args, commandLabel, { withBody = false } = {}) {
  // Posicional OU --issue <n> (DX: consistente com --milestone dos outros comandos)
  const flagRef = args.flags?.issue != null && args.flags.issue !== true ? String(args.flags.issue) : null;
  const ref = args.positional?.[0] ?? flagRef;
  if (!ref) {
    return {
      fail: fail(
        'Argumento obrigatório: número (#N), substring do título ou --issue <n>',
        `Uso: prismanage github ${commandLabel} <#issue>`,
      ),
    };
  }
  let issue;
  try {
    issue = resolveIssueRef(ref);
  } catch (err) {
    return { fail: fail(err.message, 'Use o número da issue (#N) para busca exata') };
  }
  if (!withBody) return { issue };

  const meta = findIssueWithMetadata(issue.number);
  return { issue, meta };
}

/**
 * Gate de state CANÔNICO: falha se a issue está CLOSED.
 * Previne o drift de estado (regressão #95: issue CLOSED reportada como
 * executável/In Progress). Fail-open: state ausente/inesperado ⇒ trata como 'open'
 * (nunca bloqueia sem confirmação — REST pode omitir o campo).
 * Uso: const gate = requireOpenIssue(meta, 'check playbook'); if (gate.fail) return gate.fail;
 *
 * @param {{ number: number, state?: string }} meta — meta de findIssueWithMetadata
 * @param {string} commandLabel — rótulo do comando chamador (p/ mensagem)
 * @returns {{ fail?: object }} vazio se OK; { fail } se CLOSED
 */
export function requireOpenIssue(meta, commandLabel) {
  if ((meta?.state ?? 'open') !== 'closed') return {};
  return {
    fail: fail(
      `Issue #${meta.number} está CLOSED — ${commandLabel} não se aplica a issue fechada`,
      'Escolha a próxima da fila: prismanage github check queue',
      { issue_state: 'closed' },
    ),
  };
}
