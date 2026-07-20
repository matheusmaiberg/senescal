/**
 * github/check/gates.mjs — Executa os gates declarados na issue (bloco ```gates)
 *
 * O implementador não escolhe quais verificações rodar: elas estão declaradas
 * NA issue (uma por linha, dentro de ```gates). Este plugin extrai e executa
 * cada comando na raiz do projeto, parando no primeiro que falhar.
 *
 * Comando: prismanage github check gates <#issue> [--list]
 *
 * Flags:
 *   --list   Só imprime os comandos, sem executar (inspeção)
 *
 * Convenção: gates devem ser READ-ONLY (tsc --noEmit, prisma validate,
 * vitest run) — nunca comandos que mutam o repo (migrate dev, add, commit).
 */

import { spawnSync } from 'node:child_process';
import { parseGatesBlock } from '../lib/github.mjs';
import { requireAuth, requireIssueArg, fail, succeed } from '../lib/plugin-kit.mjs';

const GATE_TIMEOUT_MS = 300_000; // tsc/testes podem demorar

// Denylist determinística de mutação — gate declarado errado falha ANTES de rodar.
const FORBIDDEN = /\b(migrate\s+dev(?!\s+--create-only)|git\s+(add|commit|push|reset|checkout)|rm\s|del\s|prisma\s+db\s+push)\b/;

export function runGate(command, cwd) {
  // Comando declarado NA issue (revisado por humano/planner, no repo do próprio
  // usuário — mesmo trust boundary do pre-commit). Delegamos a seleção do shell e
  // o quoting ao Node core via `shell: true`: no Windows o Node roda
  // `%ComSpec% /d /s /c "<command>"` COM windowsVerbatimArguments — o wrap de
  // aspas externas + verbatim é justamente o que o spawn manual de cmd.exe NÃO
  // fazia, causando o falso-negativo "Unterminated string constant" em
  // `node -e "…\"…\"…"`. No POSIX vira `/bin/sh -c <command>`, idêntico ao anterior.
  const result = spawnSync(command, {
    cwd,
    encoding: 'utf-8',
    timeout: GATE_TIMEOUT_MS,
    shell: true,
  });
  const out = `${result.stdout ?? ''}${result.stderr ?? ''}`.trim();
  return { ok: result.status === 0 && !result.error && !result.signal, status: result.status, out };
}

export default {
  name: 'github-check-gates',
  description: 'Executa os gates declarados no bloco ```gates da issue (verificação pós-implementação)',
  severity: 'error',
  when: ['manual'],
  supports_dry_run: false,
  usage: [
    'prismanage github check gates 15           # roda os gates da issue #15',
    'prismanage github check gates 15 --list    # só lista, sem executar',
  ],

  async run(ctx) {
    const { log, args, paths } = ctx;
    const listOnly = args.flags.list === true;

    const auth = requireAuth();
    if (auth.fail) return auth.fail;

    const res = requireIssueArg(args, 'check gates', { withBody: true });
    if (res.fail) return res.fail;
    const { issue, meta } = res;

    const gates = parseGatesBlock(meta.body ?? '');

    if (gates.length === 0) {
      return fail(
        `Issue #${issue.number} não tem bloco \`\`\`gates`,
        'spec-planner deve declarar os gates na issue (uma linha por comando, read-only)',
      );
    }

    const forbidden = gates.filter((g) => FORBIDDEN.test(g));
    if (forbidden.length > 0) {
      return fail(
        `Gate com comando mutante proibido: ${forbidden.join(' · ')}`,
        'Gates devem ser read-only (tsc --noEmit, prisma validate, vitest run)',
      );
    }

    if (listOnly) {
      return succeed(`Issue #${issue.number}: ${gates.length} gate(s) declarados`, { gates, details: gates });
    }

    const details = [];
    for (const [idx, command] of gates.entries()) {
      log.info(`Gate ${idx + 1}/${gates.length}: ${command}`);
      const r = runGate(command, paths.root);
      if (!r.ok) {
        const tail = r.out.split(/\r?\n/).slice(-15).join('\n');
        return fail(
          `Gate FALHOU (${idx + 1}/${gates.length}): ${command}`,
          'Corrija e rode novamente antes de commitar/abrir PR',
          { gates, failed_gate: command, details: [...details, `✗ ${command}`, tail] },
        );
      }
      details.push(`✓ ${command}`);
    }

    return succeed(`Todos os ${gates.length} gate(s) da issue #${issue.number} passaram`, {
      gates,
      details,
      next_command: `git add <arquivos> && git commit → prismanage github sync push → prismanage github sync pr`,
    });
  },
};
