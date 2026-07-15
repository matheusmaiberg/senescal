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
 * PRECISÃO — trabalha por SEGMENTO de comando, não por regex no comando inteiro.
 * Um manager só dispara em POSIÇÃO DE COMANDO (início, ou após separador de
 * shell: ; | & && || newline paren). Isso evita o footgun de bloquear
 * `git commit -m "migra de npm para pnpm"` (npm em prosa) — bug que o
 * pretool-prismanage-lock tem por casar o comando todo. As EXCEÇÕES são testadas
 * contra o próprio segmento do manager, não o comando inteiro, então uma flag
 * legítima de OUTRO segmento (`npm install && git config --global`) não vaza.
 *
 * EXCEÇÕES (comandos legítimos que NÃO são gestão de deps do repo):
 *   - instalação GLOBAL de ferramenta: `npm install -g <pkg>` / `--global`
 *     (ex.: README instrui `npm install -g prismanage` p/ o usuário final);
 *   - publicação: `npm publish` / `yarn publish` (release);
 *   - `npx only-allow` (usado pelo próprio preinstall guard);
 *   - consultas read-only ao registry: `npm view/info/ping/whoami/owner/...`.
 */

import fs from 'node:fs';
import { pathToFileURL } from 'node:url';

// Encontra cada invocação de manager em POSIÇÃO DE COMANDO e captura o segmento
// dela (até o próximo separador de shell). `[^\n;&|]*` faz o segmento não cruzar
// `&&`/`||`/`;`/`|`, isolando as flags de cada comando encadeado.
const SEGMENT_RE = /(?:^|[\n;&|(])\s*((?:npm|yarn|bun|npx)\b[^\n;&|]*)/g;

// Exceções — testadas contra o SEGMENTO do manager (não o comando inteiro).
const ALLOW = [
  /\s-g\b/, //                                   -g (install global)
  /--global\b/, //                               --global explícito
  /\bpublish\b/, //                              npm/yarn publish (release)
  /^npx\s+only-allow\b/, //                      guard do preinstall
  /^npm\s+(?:view|info|ping|whoami|owner|dist-tag|search|ls|list|outdated)\b/, // read-only
];

// Redirecionamentos didáticos: verbo cru -> equivalente pnpm.
const HINTS = [
  { re: /\b(?:install|i|ci)\b/, use: 'pnpm install' },
  { re: /\badd\b/, use: 'pnpm add <pkg>' },
  { re: /^npm\s+run\b/, use: 'pnpm <script> (ou pnpm run <script>)' },
  { re: /^npm\s+test\b/, use: 'pnpm test' },
  { re: /^npm\s+exec\b|^npx\b/, use: 'pnpm exec <cmd> (ou pnpm dlx <pkg>)' },
];

/**
 * Decisão pura (exportada para teste): devolve o segmento bloqueado + a dica,
 * ou null se o comando é permitido. Bloqueia se ALGUM segmento de manager em
 * posição de comando não casar nenhuma exceção.
 * @param {string} cmd
 * @returns {{ segment: string, use: string } | null}
 */
export function decide(cmd) {
  const text = String(cmd || '');
  SEGMENT_RE.lastIndex = 0;
  let m;
  while ((m = SEGMENT_RE.exec(text)) !== null) {
    const segment = m[1].trim();
    if (ALLOW.some((re) => re.test(segment))) continue; // exceção legítima
    const hint = HINTS.find((h) => h.re.test(segment));
    return { segment, use: hint ? hint.use : 'pnpm <cmd>' };
  }
  return null;
}

/** Protocolo do hook: lê o payload no stdin, decide, emite deny se bloquear. */
function main() {
  try {
    const raw = fs.readFileSync(0, 'utf8');
    const input = raw ? JSON.parse(raw) : {};
    if (input.tool_name !== 'Bash') process.exit(0);

    const hit = decide(input.tool_input?.command || '');
    if (!hit) process.exit(0);

    const reason =
      'Este monorepo usa pnpm (pnpm-workspace.yaml + pnpm-lock.yaml versionados). ' +
      'npm/yarn/bun geram lockfile incompatível e quebram o node_modules. ' +
      'Use: ' + hit.use + '. ' +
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
}

// Só roda o protocolo quando invocado como script (não no import do teste).
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main();
}
