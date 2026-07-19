/**
 * agent/lib/command-guard.mjs — Façade do guard de comandos sensíveis (TG-05).
 *
 * A lógica canônica vive em `templates/claude/hooks/lib/sensitive-commands.mjs`
 * (zero-deps, isolada para hook — não pode importar de `src/`). Este módulo
 * re-expõe a decisão para consumidores do `src/` (futuros plugins `agent check`
 * ou um futuro `agent guard command <cmd>`), mantendo DRY: uma fonte da verdade.
 *
 * Importar de templates/ é o padrão já adotado pelos testes em
 * `test/hooks-command-verbs.test.mjs` e `test/pretool-package-manager.test.mjs`.
 *
 * Especificação: AC-023..026 (spec agent-comms). O hook `pretool-guard.mjs`
 * consome direto da lib em templates/, não daqui (ele é isolado).
 */

export {
  RULES_PERSONA,
  decideSensitiveCommand,
} from '../../../templates/claude/hooks/lib/sensitive-commands.mjs';
