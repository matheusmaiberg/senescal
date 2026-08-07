/**
 * rules/package-manager.mjs — Hook de gerenciador de pacote.
 *
 * TRAVA npm/yarn/bun/npx e redireciona para pnpm. O monorepo é 100% pnpm;
 * rodar outro manager gera lockfile incompatível e quebra node_modules.
 *
 * EXCEÇÕES (comandos legítimos liberados):
 *   - instalação GLOBAL (-g, --global)
 *   - publicação (npm publish, yarn publish)
 *   - npx only-allow (preinstall guard)
 *   - consultas read-only (npm view, info, ping, whoami, ...)
 *
 * ═══════════════════════════════════════════════════════════════════════════
 * PARA AGENTES — COMO SE PORTAR:
 * ═══════════════════════════════════════════════════════════════════════════
 *
 * ✅ Comandos `prismanage` NÃO são bloqueados por este hook — passam livremente.
 *
 * ❌ Este hook bloqueia APENAS npm/yarn/bun/npx:
 *    - npm install / npm i / npm ci
 *    - npm add / npm run / npm test / npm exec
 *    - yarn / bun / npx (sem exceções)
 *
 * ✅ Exemplos PERMITIDOS (passam por este hook sem bloqueio):
 *    - prismanage github sync push / sync pr / sync done
 *    - prismanage github check context / queue / etc.
 *    - prismanage list
 *    - pnpm install / pnpm run / pnpm exec / pnpm --filter
 *    - npm i -g <tool> (instalação global, exceção)
 *    - npm view / npm info / npm ping / npm whoami (read-only, exceção)
 *    - git status / git log / git diff / git add / git commit
 *
 * 💡 Se você recebeu deny deste hook:
 *    - Use `pnpm` no lugar de npm/yarn/bun/npx
 *    - Ex: `pnpm install`, `pnpm run build`, `pnpm exec tsc --noEmit`
 *    - Para instalação global: `npm i -g <tool>` é permitido
 *
 * Ver cheatsheet completo: .claude/hooks/HOOKS-CHEATSHEET.md
 * ═══════════════════════════════════════════════════════════════════════════
 */

import { commandSegments } from '../conditions/command-matches.mjs';
import { deny } from '../actions/deny.mjs';

export const meta = {
  name: 'package-manager',
  events: ['PreToolUse'],
  priority: 90,
};

const MANAGERS = new Set(['npm', 'yarn', 'bun', 'npx']);

/** Hints didáticos: regex → equivalente pnpm. */
const HINTS = [
  { re: /\b(?:install|i|ci)\b/, use: 'pnpm install' },
  { re: /\badd\b/, use: 'pnpm add <pkg>' },
  { re: /^npm\s+run\b/, use: 'pnpm <script> (ou pnpm run <script>)' },
  { re: /^npm\s+test\b/, use: 'pnpm test' },
  { re: /^(?:npm\s+exec|npx)\b/, use: 'pnpm exec <cmd> (ou pnpm dlx <pkg>)' },
];

/**
 * Monta regex de exceções a partir do config (exceptions + readOnlyPrefixes).
 * @param {object} config — rule config
 * @returns {RegExp[]}
 */
function buildAllowPatterns(config) {
  const exceptions = config.exceptions || ['-g', '--global', 'publish', 'only-allow'];
  const readOnly = config.readOnlyPrefixes || ['view', 'info', 'ping', 'whoami', 'owner', 'dist-tag', 'search', 'ls', 'list', 'outdated'];
  return [
    /\s-g\b/,
    /--global\b/,
    /\bpublish\b/,
    /^npx\s+only-allow\b/,
    new RegExp(`^npm\\s+(?:${readOnly.join('|')})\\b`),
  ];
}

/**
 * Decisão pura: devolve { segment, use } ou null se permite.
 * @param {string} cmd
 * @param {object} config — rule config
 * @returns {{ segment: string, use: string } | null}
 */
export function decide(cmd, config = {}) {
  const ALLOW = buildAllowPatterns(config);
  for (const segment of commandSegments(cmd)) {
    const first = segment.split(/\s+/)[0];
    if (!MANAGERS.has(first)) continue;
    if (ALLOW.some((re) => re.test(segment))) continue;
    const hint = HINTS.find((h) => h.re.test(segment));
    return { segment, use: hint ? hint.use : 'pnpm <cmd>' };
  }
  return null;
}

export function matches(input, { rule }) {
  if (input.tool_name !== 'Bash') return false;
  const cmd = String(input.tool_input?.command || '');
  return decide(cmd, rule) !== null;
}

export function execute(input, { rule }) {
  const cmd = String(input.tool_input?.command || '');
  const hit = decide(cmd, rule);
  if (!hit) return null;
  return deny(
    '⛔ BLOQUEADO: npm/yarn/bun detectado.\n\n' +
    '✅ REGRA: este repo usa **pnpm**. npm/yarn estão bloqueados para evitar conflitos de lockfile.\n\n' +
    '✅ IMPORTANTE: comandos `prismanage` NÃO são afetados por este hook — use-os livremente.\n\n' +
    '→ Use: ' + hit.use + '\n\n' +
    '## Como se portar:\n' +
    '- Use `pnpm` para tudo (install, run, exec, filter)\n' +
    '- Exceção: `npm i -g` (instalação global) é permitida\n' +
    '- Comandos `prismanage ...` são SEMPRE permitidos (não são package managers)\n' +
    '- Na dúvida: `prismanage list` mostra todos os comandos disponíveis\n\n' +
    '(Exceções liberadas: install -g de ferramenta, publish, npm view. Para ajustar, edite .claude/hooks/config.json → package-manager.)'
  );
}
