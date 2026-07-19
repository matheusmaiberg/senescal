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

import { writeCheckpoint } from '../lib/checkpoint.mjs';
import { readMailbox } from '../lib/mailbox.mjs';
import { resolveAssignments } from '../lib/resolver.mjs';
// DRY (review c1, E2): issue-ref e normalização de path vêm das fontes únicas.
import { normPath } from '../lib/paths.mjs';
import { parseIssueNumber } from '#lib/issue-ref';

const USAGE = [
  'prismanage agent sync checkpoint <issue> [--stage <estado>] [--files "a.mjs,b.mjs"] [--next "texto"] [--note "decisões"] [--spoke <nome>]',
];

/**
 * Flag → string: `true` (booleana, usuário esqueceu o valor) vira `''`;
 * número (parseArgs converte `--note 42` em Number) é stringificado em vez de
 * descartado em silêncio (review c1, I3).
 */
function flagString(value) {
  if (typeof value === 'string') return value;
  if (typeof value === 'number') return String(value);
  return '';
}

/**
 * Persona da sessão atual: assignment cuja worktree bate com o cwd corrente.
 * Comparação via normPath compartilhado (review c1, W1: sem case-fold no
 * win32, `C:` vs `c:` entre git worktree list e o cwd quebrava a resolução).
 */
function resolveCurrentSpoke(ctx) {
  const cwd = normPath(ctx.paths.root);
  const mine = resolveAssignments(ctx).find((a) => a.path && normPath(a.path) === cwd);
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
    const issueNumber = parseIssueNumber(ctx.args.positional[0]);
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
