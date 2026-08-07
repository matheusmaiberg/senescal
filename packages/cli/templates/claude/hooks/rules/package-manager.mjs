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
 * ❌ Bloqueia APENAS npm/yarn/bun/npx (use `pnpm`).
 * 💡 Se recebeu deny: use `pnpm install`, `pnpm run`, `pnpm exec`, etc.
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
    'Este monorepo usa pnpm (pnpm-workspace.yaml + pnpm-lock.yaml versionados). ' +
    'npm/yarn/bun geram lockfile incompatível e quebram o node_modules. ' +
    'Use: ' + hit.use + '. ' +
    '(Exceções liberadas: install -g de ferramenta, publish, npm view. Para ' +
    'ajustar, edite .claude/hooks/config.json → package-manager.)'
  );
}
