/**
 * test/hooks-rule-contract-docs.test.mjs — exemplos da §9.6 parseiam (#428)
 *
 * Trava a classe "exemplo que não parseia": os blocos ```javascript da
 * §9.6 de docs/arquitetura/sistemas/hooks.md ("Como criar uma rule
 * customizada") são copiáveis de verdade — cada bloco é gravado num
 * arquivo temp `.mjs` e validado com `node --check`. Um placeholder de
 * branch ou qualquer erro de sintaxe reprova aqui
 * antes de virar ReferenceError/fail-open silencioso na rule copiada.
 *
 * Nota: `node --check` só valida sintaxe — `deny(...)` sem import parseia
 * (e só quebra em runtime, engolido pelo fail-open do runner). Por isso o
 * bloco 1 também é travado por um `assert.match` do import de `deny` abaixo.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const TEST_DIR = path.dirname(fileURLToPath(import.meta.url));
// test/ -> packages/cli/ -> packages/ -> raiz do repo
const REPO_ROOT = path.join(TEST_DIR, '..', '..', '..');
const HOOKS_MD = path.join(REPO_ROOT, 'docs', 'arquitetura', 'sistemas', 'hooks.md');

/** Blocos ```javascript contidos só na seção indicada (até a próxima `## `). */
function sectionJavaScriptBlocks(raw, heading) {
  const start = raw.indexOf(heading);
  assert.ok(start >= 0, `seção '${heading}' não encontrada em ${HOOKS_MD}`);
  const rest = raw.slice(start + heading.length);
  const next = rest.search(/\n## \d/);
  const section = next >= 0 ? rest.slice(0, next) : rest;
  return [...section.matchAll(/```javascript\r?\n([\s\S]*?)```/g)].map((m) => m[1]);
}

test('§9.6 do hooks.md: todo bloco javascript parseia (node --check)', () => {
  assert.ok(fs.existsSync(HOOKS_MD), `hooks.md não encontrado: ${HOOKS_MD}`);
  const blocks = sectionJavaScriptBlocks(
    fs.readFileSync(HOOKS_MD, 'utf8'),
    '### 9.6 Como criar uma rule customizada',
  );
  // Sanity anti-vácuo: a seção tem ao menos o exemplo-contrato e o exemplo completo.
  assert.ok(blocks.length >= 2, `esperava >=2 blocos na §9.6, achou ${blocks.length}`);
  // `node --check` não pega `deny` sem import (parseia; só quebra em runtime).
  assert.match(
    blocks[0],
    /import\s*\{\s*deny\s*\}\s*from\s*'\.\.\/actions\/deny\.mjs'/,
    'bloco 1 da §9.6 deve importar deny de ../actions/deny.mjs (exemplo copiável, #428)',
  );

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'hooks-rule-contract-'));
  try {
    blocks.forEach((code, i) => {
      const file = path.join(tmpDir, `block-${i}.mjs`);
      fs.writeFileSync(file, code);
      try {
        const r = spawnSync(process.execPath, ['--check', file], { encoding: 'utf8' });
        assert.equal(
          r.status, 0,
          `bloco ${i} da §9.6 falhou em node --check:\n${r.stderr || r.stdout || ''}`,
        );
      } finally {
        fs.rmSync(file, { force: true });
      }
    });
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
