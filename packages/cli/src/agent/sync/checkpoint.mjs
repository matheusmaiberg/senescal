/**
 * agent/sync/checkpoint.mjs — Grava o checkpoint estruturado de uma issue (TG-02, issue #175).
 *
 * Comando:
 *   prismanage agent sync checkpoint <issue> [--stage <estado>]
 *     [--files "a.mjs,b.mjs"] [--next "texto"] [--note "decisões"] [--spoke <nome>]
 *
 * Compõe agent/lib/checkpoint.mjs (TG-01, snapshot em disco) com
 * agent/lib/mailbox.mjs (embute o mailbox pendente do spoke na seção
 * "Mailbox pendente" — um único arquivo concentra tudo que se precisa pra
 * reidratar depois de um /clear ou troca de issue, AX-001..003).
 *
 * `--spoke` é opcional: por padrão resolve a persona da sessão atual cruzando
 * a worktree corrente (ctx.paths.root) com os assignments do resolver
 * (agent/lib/resolver.mjs — mesma fonte usada por `agent check status`). Sem
 * persona registrada para esta worktree, PARE e peça `--spoke` explícito —
 * nunca adivinha um spoke (um checkpoint gravado no arquivo errado é pior do
 * que a falha loud).
 *
 * Multi-provedor (AX-008): tudo arquivo + CLI — zero dependência de recurso
 * exclusivo do Claude Code.
 *
 * severity: 'info'  ·  when: ['manual']
 */

import path from 'node:path';
import { writeCheckpoint } from '../lib/checkpoint.mjs';
import { readMailbox } from '../lib/mailbox.mjs';
import { resolveAssignments } from '../lib/resolver.mjs';

const USAGE = [
  'prismanage agent sync checkpoint <issue> [--stage <estado>] [--files "a.mjs,b.mjs"] [--next "texto"] [--note "decisões"] [--spoke <nome>]',
];

/** Aceita `175`, `'175'` ou `'#175'`. `null` se não for um inteiro positivo. */
function normalizeIssueNumber(raw) {
  const n = Number(String(raw ?? '').replace(/^#/, '').trim());
  return Number.isInteger(n) && n > 0 ? n : null;
}

/** Flag pode vir `true` (booleana, sem valor) se o usuário esquecer o argumento — nunca vira string nesse caso. */
function flagString(value) {
  return typeof value === 'string' ? value : '';
}

/** Persona da sessão atual: assignment cuja worktree bate com o cwd corrente. */
function resolveCurrentSpoke(ctx) {
  const cwd = path.resolve(ctx.paths.root);
  const mine = resolveAssignments(ctx).find((a) => a.path && path.resolve(a.path) === cwd);
  return mine?.role ?? null;
}

function formatMailboxPending(messages) {
  if (!messages.length) return '(nenhuma mensagem pendente)';
  return messages.map((m) => `- [${m.timestamp}] ${m.from} (${m.type}): ${m.content}`).join('\n');
}

export default {
  name: 'agent-sync-checkpoint',
  description: 'Grava checkpoint estruturado de uma issue (agent-comms/<spoke>-context-<issue>.md) — snapshot p/ troca de issue ou compactação',
  severity: 'info',
  when: ['manual'],
  usage: USAGE,

  async run(ctx) {
    const issueNumber = normalizeIssueNumber(ctx.args.positional[0]);
    if (!issueNumber) {
      return {
        ok: false,
        message: `Argumento obrigatório: <issue> (número). Recebido: "${ctx.args.positional[0] ?? ''}"`,
        fix_hint: USAGE.join('\n'),
        open_questions: [],
      };
    }

    const spokeFlag = flagString(ctx.args.flags.spoke).trim();
    const spoke = spokeFlag || resolveCurrentSpoke(ctx);
    if (!spoke) {
      return {
        ok: false,
        message: 'Não foi possível resolver o spoke (persona) da sessão atual nesta worktree',
        fix_hint: 'Passe explicitamente: agent sync checkpoint <issue> --spoke <nome> (ex.: implementor, pr-reviewer)',
        open_questions: [],
      };
    }

    const filesFlag = flagString(ctx.args.flags.files);
    const filesTouched = filesFlag ? filesFlag.split(',').map((f) => f.trim()).filter(Boolean) : [];

    const pending = readMailbox(ctx, spoke);

    let file;
    try {
      file = writeCheckpoint(ctx, spoke, issueNumber, {
        pipelineState: flagString(ctx.args.flags.stage),
        filesTouched,
        decisions: flagString(ctx.args.flags.note),
        nextAction: flagString(ctx.args.flags.next),
        mailboxPending: formatMailboxPending(pending),
      });
    } catch (err) {
      return { ok: false, message: err.message, fix_hint: USAGE.join('\n'), open_questions: [] };
    }

    return {
      ok: true,
      message: `Checkpoint salvo: ${spoke} — issue #${issueNumber}`,
      file,
      spoke,
      issue_number: issueNumber,
      details: [
        `Arquivo: ${file}`,
        `Mailbox pendente incluído (${pending.length} mensagem(ns))`,
      ],
      fix_hint: null,
      open_questions: [],
    };
  },
};
