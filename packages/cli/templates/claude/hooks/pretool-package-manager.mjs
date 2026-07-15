#!/usr/bin/env node
/**
 * pretool-package-manager.mjs — Hook PreToolUse (matcher: Bash).
 *
 * TRAVA gerenciadores de pacote que NÃO são o pnpm (npm, yarn, bun, npx) e
 * redireciona para o pnpm. Este monorepo é 100% pnpm (pnpm-workspace.yaml +
 * pnpm-lock.yaml versionados); rodar `npm install`/`yarn` gera um lockfile
 * incompatível que some com deps (ex.: smol-toml) e quebra o node_modules e a
 * suite. Quem nega é o harness, não o modelo: é determinístico.
 *
 * Desacoplado: roda AO LADO de pretool-guard.mjs (árvore suja) e
 * pretool-prismanage-lock.mjs (publicação git/gh) — cada um com uma
 * responsabilidade. Fail-open: erro -> exit 0.
 *
 * EXCEÇÕES (comandos legítimos que NÃO são gestão de deps do repo):
 *   - instalação GLOBAL de ferramenta: `npm install -g <pkg>`, `npm i -g`
 *     (ex.: o README instrui `npm install -g prismanage` p/ o usuário final);
 *   - publicação: `npm publish` / `yarn publish` (release do pacote);
 *   - `npx only-allow` (usado pelo próprio preinstall guard).
 */

import fs from 'node:fs';

// Programas de gestão de pacote bloqueados (exceto pnpm). Word-boundary p/ não
// casar substrings acidentais (ex.: "npmlog", "companion").
const BLOCKED = /(^|[\s;|&(])(npm|yarn|bun|npx)(\s|$)/;

// Exceções: se a linha casar QUALQUER uma destas, deixa passar.
const ALLOW = [
  /\b(install|i|add)\b[^\n]*\s-g(\b|lobal)/, //  install/add global de ferramenta
  /\s--global\b/, //                             flag --global explícita
  /\bpublish\b/, //                              npm/yarn publish (release)
  /\bnpx\s+only-allow\b/, //                     guard do preinstall
  /\bnpm\s+(view|info|ping|whoami|owner|dist-tag|search)\b/, // consultas read-only ao registry
];

// Redirecionamentos didáticos: verbo cru -> equivalente pnpm.
const HINTS = [
  { re: /\b(npm|yarn|bun)\s+(install|i|ci)\b/, use: 'pnpm install' },
  { re: /\b(npm|yarn|bun)\s+add\b/, use: 'pnpm add <pkg>' },
  { re: /\bnpm\s+run\b/, use: 'pnpm <script> (ou pnpm run <script>)' },
  { re: /\bnpm\s+test\b/, use: 'pnpm test' },
  { re: /\bnpm\s+exec\b|\bnpx\b/, use: 'pnpm exec <cmd> (ou pnpm dlx <pkg>)' },
  { re: /\byarn\b/, use: 'pnpm <cmd>' },
  { re: /\bbun\b/, use: 'pnpm <cmd>' },
];

try {
  const raw = fs.readFileSync(0, 'utf8');
  const input = raw ? JSON.parse(raw) : {};
  if (input.tool_name !== 'Bash') process.exit(0);

  const cmd = String(input.tool_input?.command || '');

  if (!BLOCKED.test(cmd)) process.exit(0);
  if (ALLOW.some((re) => re.test(cmd))) process.exit(0);

  const hit = HINTS.find((h) => h.re.test(cmd));
  const use = hit ? hit.use : 'pnpm <cmd>';

  const reason =
    'Este monorepo usa pnpm (pnpm-workspace.yaml + pnpm-lock.yaml versionados). ' +
    'npm/yarn/bun geram lockfile incompatível e quebram o node_modules. ' +
    'Use: ' + use + '. ' +
    '(Exceções liberadas: install -g de ferramenta, publish, npm view. Para ' +
    'ajustar, edite .claude/hooks/pretool-package-manager.mjs.)';

  process.stdout.write(
    JSON.stringify({
      hookSpecificOutput: {
        hookEventName: 'PreToolUse',
        permissionDecision: 'deny',
        permissionDecisionReason: reason,
      },
    })
  );
  process.exit(0);
} catch {
  // fail-open: bug na trava nunca bloqueia trabalho legítimo.
  process.exit(0);
}
