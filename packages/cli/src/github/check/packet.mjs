/**
 * github/check/packet.mjs — Recorte determinístico de contexto POR PAPEL.
 *
 * Comando: prismanage github check packet <ref> --role <role>
 *
 * Wire fino sobre a Context Layer (até aqui DORMENTE): resolve a issue
 * (`<ref>` posicional — número/substring — ou `--issue <n>`), monta o
 * `ContextPacket` via `readContext()` e imprime o recorte markdown POR PAPEL
 * via `renderForRole()`. É o primitivo do handoff determinístico (#196):
 * o orquestrador passa só `#N + --role`; o contexto é EXPANDIDO pelo comando,
 * não carregado pela janela dele.
 *
 * Funcional, ZERO classe nova — só compõe funções já testadas:
 *   readContext()  (github/lib/context-read.mjs — montagem degradável do packet)
 *   renderForRole() (lib/context/render.mjs — recorte por papel, CTX-010)
 *   resolveActors()/resolvePersonas() (github/lib/github.mjs — registry injetado)
 *
 * Read-only — não modifica nada. Depende de auth gh (readContext bate no GitHub).
 */

import { requireAuth, requireIssueArg, fail, succeed } from '../lib/plugin-kit.mjs';
import { REPO_OWNER, REPO_NAME } from '../lib/config.mjs';
import { resolveActors, resolvePersonas } from '../lib/github.mjs';
import { readContext } from '../lib/context-read.mjs';
import { renderForRole, ROLE_VIEWS } from '../../lib/context/render.mjs';

/**
 * Papéis com recorte determinístico próprio = chaves de `ROLE_VIEWS`. É o
 * conjunto válido de `--role` neste comando: papel custom (via config
 * `journal.actors`) cairia em `DEFAULT_VIEW` no render, então aqui restringimos
 * ao vocabulário de recortes documentado (CTX-010) para dar erro claro cedo.
 * @type {ReadonlyArray<string>}
 */
export const VALID_ROLES = Object.freeze(Object.keys(ROLE_VIEWS));

/**
 * Valida a flag `--role` contra as chaves de `ROLE_VIEWS`. PURO/testável — sem
 * rede, sem auth. Ausente (`--role` sem valor → `true`), `null`/`undefined`, ou
 * fora do conjunto → `{ fail }` com `fix_hint` listando os papéis válidos.
 * @param {unknown} role — `args.flags.role` (string quando informado)
 * @returns {{ role?: string, fail?: object }}
 */
export function requireRoleFlag(role) {
  if (typeof role !== 'string' || !Object.prototype.hasOwnProperty.call(ROLE_VIEWS, role)) {
    const given = typeof role === 'string' ? `"${role}"` : '(ausente)';
    return {
      fail: fail(
        `--role ${given} inválido ou ausente`,
        `Informe --role <papel>. Papéis válidos: ${VALID_ROLES.join(', ')}`,
      ),
    };
  }
  return { role };
}

export default {
  name: 'github-check-packet',
  description: 'Imprime o recorte determinístico de contexto por papel (ContextPacket → renderForRole)',
  severity: 'warn',
  when: ['manual'],
  supports_dry_run: false, // read-only — dry-run não se aplica
  usage: [
    'prismanage github check packet 196 --role implementor',
    'prismanage github check packet "titulo da issue" --role pr-reviewer',
  ],

  async run(ctx) {
    const { log, args } = ctx;

    const auth = requireAuth();
    if (auth.fail) return auth.fail;

    // Valida o papel ANTES de resolver a issue: erro de uso é puro e barato,
    // não precisa de round-trip ao GitHub para ser reportado.
    const roleRes = requireRoleFlag(args.flags?.role);
    if (roleRes.fail) return roleRes.fail;
    const { role } = roleRes;

    const issueRes = requireIssueArg(args, 'check packet');
    if (issueRes.fail) return issueRes.fail;
    const { issue } = issueRes;

    // packet.ref usa o mesmo formato "owner/repo#N" do carimbo de frescor
    // (CTX-005) e de parseRef() em context-read.mjs.
    const ref = `${REPO_OWNER}/${REPO_NAME}#${issue.number}`;

    log.info(`Montando ContextPacket de ${ref} — papel ${role}…`);

    let packet;
    try {
      packet = await readContext(ref);
    } catch (err) {
      return fail(
        `Falha ao montar o ContextPacket de ${ref}: ${err.message}`,
        'Verifique sua autenticação (gh auth status) e o ref da issue',
      );
    }

    let rendered;
    try {
      rendered = renderForRole(packet, role, {
        actors: resolveActors(),
        personas: resolvePersonas(),
      });
    } catch (err) {
      return fail(
        `Falha ao renderizar o packet para o papel "${role}": ${err.message}`,
        `Papéis válidos: ${VALID_ROLES.join(', ')}`,
      );
    }

    // Emite o recorte markdown CRU em stdout — pronto p/ injeção no prompt do
    // subagente (mesmo padrão de context.mjs --agent-format). renderForRole já
    // termina com exatamente um '\n'; o retorno estruturado abaixo é só o
    // envelope do engine (não duplica o corpo).
    process.stdout.write(rendered);

    return succeed(`ContextPacket de ${ref} recortado para o papel ${role}`, {
      issue_number: issue.number,
      ref,
      role,
    });
  },
};
