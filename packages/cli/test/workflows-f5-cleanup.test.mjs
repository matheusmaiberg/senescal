/**
 * test/workflows-f5-cleanup.test.mjs — Invariante zero-órfãos da F5 (#359).
 *
 * A fonte da verdade dos agents passou a ser `templates/claude/personas/`
 * (renderPersonas grava em `.claude/agents/<nome>.md`); o diretório
 * congelado de templates de agents foi removido na F5. Este teste trava,
 * de forma permanente, que:
 *   (a) o diretório congelado de templates de agents NÃO existe mais;
 *   (b) o conjunto de personas concretas = `.md` de topo em
 *       `templates/claude/personas/` (não-recursivo; `_base/` fora);
 *   (c) o conjunto instalado = `.md` em `.claude/agents/` (tracked neste
 *       repo; se ausente no ambiente, o teste FALHA — é a invariante,
 *       não um skip);
 *   (d) (b) == (c) como conjuntos, com diff legível na falha.
 *
 * Raiz do repo resolvida a partir de `import.meta.url` (este teste roda
 * em `packages/cli/test/`). Não escreve nada em disco.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fsSync from 'node:fs';
import nodePath from 'node:path';
import { fileURLToPath } from 'node:url';

const TEST_DIR = nodePath.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = nodePath.resolve(TEST_DIR, '..', '..', '..');
const TEMPLATES_DIR = nodePath.join(REPO_ROOT, 'packages', 'cli', 'templates', 'claude');
const PERSONAS_DIR = nodePath.join(TEMPLATES_DIR, 'personas');
const INSTALLED_AGENTS_DIR = nodePath.join(REPO_ROOT, '.claude', 'agents');

function topLevelMdNames(dir) {
  return fsSync.readdirSync(dir, { withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name.endsWith('.md'))
    .map((entry) => entry.name.slice(0, -'.md'.length))
    .sort();
}

test('F5: diretório congelado de templates de agents não existe mais', () => {
  const frozenDir = nodePath.join(TEMPLATES_DIR, 'agents');
  assert.equal(
    fsSync.existsSync(frozenDir),
    false,
    `templates/claude/agents não deve existir pós-F5 (substituído pelas personas em templates/claude/personas/): ${frozenDir}`,
  );
});

test('F5: zero órfãos — personas concretas == agents instalados', () => {
  assert.ok(
    fsSync.existsSync(PERSONAS_DIR),
    `templates/claude/personas/ não encontrado em ${PERSONAS_DIR} — fonte das personas concretas (F5)`,
  );
  const personas = topLevelMdNames(PERSONAS_DIR);

  assert.ok(
    fsSync.existsSync(INSTALLED_AGENTS_DIR),
    `.claude/agents/ não encontrado em ${INSTALLED_AGENTS_DIR} — os agents instalados são tracked neste repo e são a invariante zero-órfãos da F5; rode "senescal setup run claude" para instalá-los (não é skip)`,
  );
  const installed = topLevelMdNames(INSTALLED_AGENTS_DIR);

  const personaSemInstalado = personas.filter((name) => !installed.includes(name));
  const instaladoSemPersona = installed.filter((name) => !personas.includes(name));
  assert.deepEqual(
    installed,
    personas,
    'Órfãos F5 — personas concretas sem agent instalado: '
      + `[${personaSemInstalado.join(', ')}]; agents instalados sem persona: `
      + `[${instaladoSemPersona.join(', ')}]`,
  );
});
