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
import { requireToken, resolveIssueRef, parseGatesBlock, findIssueWithMetadata } from '../lib/github.mjs';

const GATE_TIMEOUT_MS = 300_000; // tsc/testes podem demorar

// Denylist determinística de mutação — gate declarado errado falha ANTES de rodar.
const FORBIDDEN = /\b(migrate\s+dev(?!\s+--create-only)|git\s+(add|commit|push|reset|checkout)|rm\s|del\s|prisma\s+db\s+push)\b/;

function runGate(command, cwd) {
  // Execução via shell do SO (comando vem de issue revisada por humano/planner,
  // no repositório do próprio usuário — mesmo trust boundary do pre-commit hook).
  const isWin = process.platform === 'win32';
  const result = spawnSync(
    isWin ? 'cmd.exe' : 'sh',
    isWin ? ['/d', '/s', '/c', command] : ['-c', command],
    { cwd, encoding: 'utf-8', timeout: GATE_TIMEOUT_MS },
  );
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
    const ref = args.positional[0];
    const listOnly = args.flags.list === true;

    if (!ref) {
      return { ok: false, message: 'Argumento obrigatório: número da issue', fix_hint: 'Uso: prismanage github check gates <#issue>' };
    }

    const auth = requireToken();
    if (!auth.ok) {
      return { ok: false, message: auth.error, fix_hint: 'Execute: gh auth login' };
    }

    let issue;
    try {
      issue = resolveIssueRef(ref);
    } catch (err) {
      return { ok: false, message: err.message };
    }

    const body = findIssueWithMetadata(issue.number).body ?? '';
    const gates = parseGatesBlock(body);

    if (gates.length === 0) {
      return {
        ok: false,
        message: `Issue #${issue.number} não tem bloco \`\`\`gates`,
        fix_hint: 'spec-planner deve declarar os gates na issue (uma linha por comando, read-only)',
      };
    }

    const forbidden = gates.filter((g) => FORBIDDEN.test(g));
    if (forbidden.length > 0) {
      return {
        ok: false,
        message: `Gate com comando mutante proibido: ${forbidden.join(' · ')}`,
        fix_hint: 'Gates devem ser read-only (tsc --noEmit, prisma validate, vitest run)',
      };
    }

    if (listOnly) {
      return {
        ok: true,
        message: `Issue #${issue.number}: ${gates.length} gate(s) declarados`,
        gates,
        details: gates,
      };
    }

    const details = [];
    for (const [idx, command] of gates.entries()) {
      log.info(`Gate ${idx + 1}/${gates.length}: ${command}`);
      const r = runGate(command, paths.root);
      if (!r.ok) {
        const tail = r.out.split(/\r?\n/).slice(-15).join('\n');
        return {
          ok: false,
          message: `Gate FALHOU (${idx + 1}/${gates.length}): ${command}`,
          fix_hint: 'Corrija e rode novamente antes de commitar/abrir PR',
          gates,
          failed_gate: command,
          details: [...details, `✗ ${command}`, tail],
        };
      }
      details.push(`✓ ${command}`);
    }

    return {
      ok: true,
      message: `Todos os ${gates.length} gate(s) da issue #${issue.number} passaram`,
      gates,
      details,
      next_command: `git add <arquivos> && git commit → prismanage github sync push → prismanage github sync pr`,
    };
  },
};
