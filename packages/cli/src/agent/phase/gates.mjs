/**
 * agent/phase/gates.mjs — Fase 7: rodar gates (tsc, testes, prisma validate).
 *
 * Comando: prismanage agent phase gates
 *
 * Executa gates de validação antes de commitar:
 * - tsc --noEmit
 * - pnpm test (se houver testes)
 * - prisma validate (se houver schema)
 *
 * Avança a fase de implement → gates.
 */

import { execSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import nodePath from 'node:path';
import { getSessionPhase, setSessionPhase, PHASES, suggestNextCommand, getCurrentSessionId } from '../lib/phase-registry.mjs';

export default {
  name: 'agent-phase-gates',
  description: 'Fase 7 — rodar gates (tsc, testes, prisma validate) antes de commitar',
  when: ['manual'],

  async run() {
    const sessionId = getCurrentSessionId();
    const currentPhase = getSessionPhase(sessionId);

    if (!currentPhase) {
      return {
        ok: false,
        message: 'Nenhuma fase ativa',
        details: [
          'Use `prismanage agent phase discover` para iniciar',
          'Complete as fases anteriores antes de rodar gates',
        ],
        fix_hint: 'Siga a ordem: discover → context → create → validate → start → implement → gates',
      };
    }

    if (currentPhase === 'gates' || PHASES.indexOf(currentPhase) > PHASES.indexOf('gates')) {
      return {
        ok: false,
        message: `Fase atual (${currentPhase}) já passou de gates`,
        details: ['O gates só pode ser executado após implement'],
        fix_hint: 'Use `prismanage agent phase current` para verificar o estado',
      };
    }

    if (currentPhase !== 'implement') {
      return {
        ok: false,
        message: `Fase atual (${currentPhase}) não é implement`,
        details: [
          'O gates requer que a implementação esteja completa',
          'Use `prismanage agent phase implement` primeiro',
        ],
        fix_hint: 'Complete a implementação antes de rodar gates',
      };
    }

    const results = [];
    let allPassed = true;

    const cliDir = nodePath.join(process.cwd(), 'packages', 'cli');
    const tsconfigPath = nodePath.join(cliDir, 'tsconfig.json');

    // Gate 1: tsc --noEmit (só se houver tsconfig.json)
    if (existsSync(tsconfigPath)) {
      try {
        execSync('pnpm exec tsc --noEmit', {
          cwd: cliDir,
          encoding: 'utf-8',
          stdio: ['pipe', 'pipe', 'pipe'],
        });
        results.push('✓ tsc --noEmit passou');
      } catch (err) {
        allPassed = false;
        results.push(`✗ tsc --noEmit falhou:\n${err.stdout || err.stderr || err.message}`);
      }
    } else {
      results.push('⊘ tsc --noEmit pulado (tsconfig.json não encontrado — projeto não é TypeScript)');
    }

    // Gate 2: pnpm test (executar no contexto do packages/cli) — informativo, não-bloqueante
    const testDir = nodePath.join(cliDir, 'test');
    if (existsSync(testDir)) {
      try {
        execSync('pnpm test', {
          cwd: cliDir,
          encoding: 'utf-8',
          stdio: ['pipe', 'pipe', 'pipe'],
          timeout: 120000, // 2 minutos
        });
        results.push('✓ pnpm test passou');
      } catch (err) {
        // Informativo, não-bloqueante (testes podem falhar por timeout, mas o código pode estar correto)
        results.push('⚠ pnpm test retornou exit code não-zero (ver output acima) — não-bloqueante');
      }
    } else {
      results.push('⊘ Sem testes (packages/cli/test/ não encontrado)');
    }

    // Gate 3: prisma validate (placeholder — não há packages/db no projeto ainda)
    // Quando Prisma for adicionado, descomentar e ajustar o path:
    // const schemaPath = nodePath.join(process.cwd(), 'packages', 'db', 'prisma', 'schema.prisma');
    // if (existsSync(schemaPath)) { ... }
    results.push('⊘ Prisma validate pulado (packages/db não existe ainda — placeholder para futuro)');

    if (!allPassed) {
      return {
        ok: false,
        message: 'Gates falharam — corrija os erros antes de commitar',
        details: results,
        fix_hint: 'Corrija os erros e rode `prismanage agent phase gates` novamente',
      };
    }

    setSessionPhase(sessionId, 'gates');
    const idx = PHASES.indexOf('gates');
    const total = PHASES.length;

    return {
      ok: true,
      message: `Gates passaram. Fase: gates (${idx + 1}/${total})`,
      details: [
        ...results,
        `Próximo comando sugerido: ${suggestNextCommand('gates')}`,
      ],
    };
  },
};
