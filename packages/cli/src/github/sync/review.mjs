/**
 * github/sync/review.mjs — Comentário de review assinado (standalone, idempotente)
 *
 * Comando: prismanage github sync review <#issue>
 *            --verdict <approve|needs_fixes|reject>
 *            --cycle <n>
 *            --body-file <caminho>
 *            [--role <role>]
 *            [--append]
 *
 * Posta um comentário standalone com header assinado + findings completos do reviewer.
 * Idempotente por ciclo: se o marker `<!-- prismanage:review c<n> -->` já existe,
 * faz PATCH (re-review), nunca duplica.
 *
 * --role <role> (default 'pr-reviewer'): resolve a assinatura/identidade via
 * resolveCommentIdentity() — persona configurada (agents.personas) posta com
 * o nome/conta real dela; sem persona, comportamento idêntico a hoje
 * (renderActor(role), sessão gh auth login do dono).
 *
 * Flag --append (gap #3a):
 *   Quando o marker do ciclo já existe, --append concatena o novo body ao
 *   comentário existente (`\n\n---\n\n<novo body>`) e atualiza o verdict no
 *   header. Sem --append, comportamento atual (PATCH total) mantido.
 *
 * Próximo passo condicional:
 *   needs_fixes → sugere despachar fixer apontando para a URL do comentário
 *   approve     → sugere prismanage github sync push / sync pr
 *   reject      → sugere retornar ao spec-planner
 */

import fsSync from 'node:fs';
import { requireAuth, requireIssueArg, fail, succeed } from '../lib/plugin-kit.mjs';
import {
  listIssueComments,
  createIssueComment,
  patchIssueComment,
  checkJournalBodyLength,
  resolveCommentIdentity,
} from '../lib/github.mjs';
import { buildMarker } from '../lib/markers.mjs';

// ─── Constantes ───────────────────────────────────────────────────────────────

const VALID_VERDICTS = ['approve', 'needs_fixes', 'reject'];
const DEFAULT_ROLE = 'pr-reviewer';

/**
 * Gera o marker HTML de review para um dado ciclo.
 * Exportada (junto às demais funções puras abaixo) para teste direto, sem
 * precisar mockar auth/rede — mesmo padrão de github/lib/journal.mjs.
 * Migrado para markers.mjs (E1): token cru `c<cycle>` preservado — mesmo
 * literal byte-idêntico de antes, zero migração de dados.
 * @param {number} cycle
 * @returns {string}
 */
export function reviewMarker(cycle) {
  return buildMarker('review', { token: `c${cycle}` });
}

/**
 * Monta o header de review canônico.
 * @param {number} cycleNum
 * @param {string} verdict
 * @param {string} signature — assinatura resolvida (renderActor(role) ou nome real da persona)
 * @returns {string}
 */
export function reviewHeader(cycleNum, verdict, signature) {
  return `## 🔍 Review c${cycleNum} — ${signature} — ${verdict}`;
}

// Casa QUALQUER assinatura (superset estrito da versão anterior, que só casava
// o literal fixo "pr-reviewer · opus"). Comentários já postados no formato
// antigo continuam casando — `(.+)` cobre esse caso particular. Zero migração
// de dados necessária. O verdict (enum fechado) ancora a extremidade direita.
export const HEADER_RE = /^## 🔍 Review c(\d+) — (.+) — (approve|needs_fixes|reject)\b/;

/**
 * Substitui o verdict no header de um body de review existente, preservando
 * a assinatura original (persona pode mudar entre ciclos; não força re-escrita).
 * O header está sempre na primeira linha do comentário.
 * @param {string} existingBody
 * @param {number} cycleNum
 * @param {string} newVerdict
 * @returns {string}
 */
export function replaceVerdictInHeader(existingBody, cycleNum, newVerdict) {
  const m = existingBody.match(HEADER_RE);
  if (!m) return existingBody; // nunca deveria acontecer — HEADER_RE é superset da anterior
  const [, , signature] = m;
  return existingBody.replace(HEADER_RE, reviewHeader(cycleNum, newVerdict, signature));
}

// ─── Plugin ───────────────────────────────────────────────────────────────────

export default {
  name: 'github-sync-review',
  description: 'Posta ou atualiza comentário de review assinado na issue (idempotente por ciclo)',
  when: ['manual'],
  supports_dry_run: true,
  usage: [
    'prismanage github sync review 15 --verdict approve --cycle 1 --body-file review-c1.md',
    'prismanage github sync review 15 --verdict needs_fixes --cycle 1 --body-file review-c1.md',
    'prismanage github sync review 15 --verdict approve --cycle 2 --body-file review-c2.md --append',
    'prismanage github sync review 15 --verdict approve --cycle 1 --body-file r.md --role content-reviewer',
  ],

  async run(ctx) {
    const { log, args } = ctx;

    const auth = requireAuth();
    if (auth.fail) return auth.fail;

    const res = requireIssueArg(args, 'sync review');
    if (res.fail) return res.fail;
    const { issue } = res;

    // ─── Flags obrigatórias ───────────────────────────────────────────────────
    const verdict = args.flags.verdict;
    const cycle   = args.flags.cycle;
    const bodyFile = args.flags['body-file'];
    const appendMode = args.flags.append === true;
    const role = args.flags.role ?? DEFAULT_ROLE;

    if (!verdict) {
      return fail(
        'Flag obrigatória: --verdict',
        `Uso: prismanage github sync review <#issue> --verdict <${VALID_VERDICTS.join('|')}> --cycle <n> --body-file <arquivo>`,
      );
    }
    if (!VALID_VERDICTS.includes(verdict)) {
      return fail(
        `Verdict inválido: "${verdict}". Permitidos: ${VALID_VERDICTS.join(', ')}`,
        `Use: --verdict ${VALID_VERDICTS.join(' | --verdict ')}`,
      );
    }
    // `--cycle` sem valor vira boolean true no parser (Number(true) === 1):
    // rejeitar explicitamente para não assumir ciclo 1 silencioso (review #4 W1).
    if (cycle === undefined || cycle === true) {
      return fail(
        'Flag obrigatória: --cycle <n>',
        'Exemplo: --cycle 1',
      );
    }
    const cycleNum = Number(cycle);
    if (!Number.isInteger(cycleNum) || cycleNum < 1) {
      return fail(
        `Ciclo inválido: "${cycle}". Deve ser inteiro >= 1`,
        'Exemplo: --cycle 1',
      );
    }
    if (!bodyFile) {
      return fail(
        'Flag obrigatória: --body-file',
        'Exemplo: --body-file review-c1.md',
      );
    }

    // ─── Ler arquivo de findings ──────────────────────────────────────────────
    let findings;
    try {
      findings = fsSync.readFileSync(bodyFile, 'utf-8');
    } catch (err) {
      return fail(
        `Não foi possível ler --body-file "${bodyFile}": ${err.message}`,
        'Verifique se o caminho está correto e o arquivo existe.',
      );
    }

    // ─── Resolver identidade (persona configurada ou ator genérico) ───────────
    let signature, shOpts;
    try {
      ({ signature, shOpts } = resolveCommentIdentity(role));
    } catch (err) {
      return fail(err.message, `Verifique agents.personas["${role}"] e a env var do token no manage.config.json.`);
    }

    // ─── Montar body do comentário (novo) ────────────────────────────────────
    const marker = reviewMarker(cycleNum);
    const header = reviewHeader(cycleNum, verdict, signature);
    const newCommentBody = `${header}\n${marker}\n\n${findings.trim()}\n`;

    // ─── dry-run ──────────────────────────────────────────────────────────────
    if (args.dryRun) {
      return succeed(
        `dry-run: review c${cycleNum} na issue #${issue.number} [${verdict}]${appendMode ? ' (--append)' : ''}`,
        {
          result: 'dry-run',
          verdict,
          cycle: cycleNum,
          marker,
          append: appendMode,
          preview: newCommentBody.slice(0, 200) + (newCommentBody.length > 200 ? '…' : ''),
        },
      );
    }

    log.info(`Postando review c${cycleNum} na issue #${issue.number} [${verdict}]${appendMode ? ' (--append)' : ''}...`);

    // ─── Buscar comentário existente do mesmo ciclo ───────────────────────────
    let existing;
    try {
      const comments = listIssueComments(issue.number, { shOpts });
      existing = comments.find((c) => typeof c.body === 'string' && c.body.includes(marker));
    } catch (err) {
      return fail(
        `Falha ao listar comentários da issue #${issue.number}: ${err.message}`,
        'Verifique sua autenticação (gh auth status).',
      );
    }

    let commentResult;
    let action;
    try {
      if (existing) {
        let updatedBody;
        if (appendMode) {
          // --append: concatena novo body ao existente, atualiza verdict no header
          const withNewVerdict = replaceVerdictInHeader(existing.body, cycleNum, verdict);
          const appended = `${withNewVerdict.trimEnd()}\n\n---\n\n${findings.trim()}\n`;
          checkJournalBodyLength(appended);
          updatedBody = appended;
        } else {
          // PATCH total — re-review substitui o body completo
          checkJournalBodyLength(newCommentBody);
          updatedBody = newCommentBody;
        }
        commentResult = patchIssueComment(existing.id, updatedBody, { shOpts });
        action = appendMode ? 'acrescentado' : 'atualizado';
      } else {
        // POST — primeiro review deste ciclo
        checkJournalBodyLength(newCommentBody);
        commentResult = createIssueComment(issue.number, newCommentBody, { shOpts });
        action = 'criado';
      }
    } catch (err) {
      if (err.message && err.message.includes('65536')) {
        return fail(
          err.message,
          'Reduza o tamanho do arquivo --body-file ou divida o review em seções.',
        );
      }
      return fail(
        `Falha ao ${existing ? 'atualizar' : 'criar'} comentário de review: ${err.message}`,
        'Verifique sua autenticação (gh auth status).',
      );
    }

    const url = commentResult.html_url;

    // ─── Próximo passo condicional ────────────────────────────────────────────
    let next_command;
    if (verdict === 'approve') {
      next_command = `prismanage github sync push && prismanage github sync pr`;
    } else if (verdict === 'needs_fixes') {
      next_command = `Agent(github-implementor, model=sonnet): "leia o comentário review c${cycleNum} da issue #${issue.number} em ${url} e aplique as correções"`;
    } else {
      // reject
      next_command = `Agent(spec-planner, model=fable): re-especifique a issue #${issue.number} — review c${cycleNum} rejeitou a implementação`;
    }

    return succeed(
      `#${issue.number}: review c${cycleNum} ${action} [${verdict}] — ${url}`,
      {
        issue_number: issue.number,
        verdict,
        cycle: cycleNum,
        result: action,
        append: appendMode,
        comment_id: commentResult.id,
        url,
        role,
        signature,
        next_command,
      },
    );
  },
};
