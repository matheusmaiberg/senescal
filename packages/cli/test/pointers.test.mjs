/**
 * test/pointers.test.mjs — Validação de ponteiro (lib/context/pointers.mjs, CTX-008)
 *
 * Cobertura obrigatória (issue #50/TG-05):
 *   - path/glob inexistente → stale
 *   - id EARS ausente no ears.md → stale
 *   - ponteiros válidos (arquivo existe / id EARS presente) → passam
 *   - ponteiro morto NUNCA é injetado como válido no packet (validatePointers)
 *
 * Seam injetável (root tmp + earsContent em memória) — determinístico, sem
 * depender do layout do repo real.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fsSync from 'node:fs';
import os from 'node:os';
import nodePath from 'node:path';

import {
  pathExists,
  globExists,
  earsIdExists,
  resolvePointer,
  validatePointerItem,
  validatePointersInSection,
  validatePointers,
} from '../src/lib/context/pointers.mjs';

import {
  SOURCE_KIND,
  COMPLETENESS,
  makeItem,
  makeSection,
  makeContextPacket,
  makeVerdict,
} from '../src/lib/context/packet.mjs';

function tmpDir(prefix) {
  return fsSync.mkdtempSync(nodePath.join(os.tmpdir(), prefix));
}

function writeFile(p, content) {
  fsSync.mkdirSync(nodePath.dirname(p), { recursive: true });
  fsSync.writeFileSync(p, content, 'utf8');
}

const EARS_FIXTURE = [
  '# EARS — Fixture',
  '',
  '**CTX-008** — QUANDO o packet referencia um arquivo, glob ou id EARS, o sistema deve validar a resolução.',
  '',
  '**CTX-009** — outro requisito qualquer.',
  '',
].join('\n');

// ─── pathExists ─────────────────────────────────────────────────────────────

test('pathExists: caminho existente → true', () => {
  const root = tmpDir('ptr-path-ok-');
  try {
    writeFile(nodePath.join(root, 'src', 'foo.mjs'), 'export const x = 1;');
    assert.equal(pathExists('src/foo.mjs', root), true);
  } finally {
    fsSync.rmSync(root, { recursive: true, force: true });
  }
});

test('pathExists: caminho inexistente → false', () => {
  const root = tmpDir('ptr-path-bad-');
  try {
    assert.equal(pathExists('src/nao-existe.mjs', root), false);
  } finally {
    fsSync.rmSync(root, { recursive: true, force: true });
  }
});

test('pathExists: ref vazio/nulo → false (nunca lança)', () => {
  const root = tmpDir('ptr-path-empty-');
  try {
    assert.equal(pathExists('', root), false);
    assert.equal(pathExists(null, root), false);
    assert.equal(pathExists(undefined, root), false);
  } finally {
    fsSync.rmSync(root, { recursive: true, force: true });
  }
});

// ─── globExists ─────────────────────────────────────────────────────────────

test('globExists: glob que casa >= 1 arquivo → true', async () => {
  const root = tmpDir('ptr-glob-ok-');
  try {
    writeFile(nodePath.join(root, 'src', 'lib', 'a.mjs'), '// a');
    writeFile(nodePath.join(root, 'src', 'lib', 'b.mjs'), '// b');
    assert.equal(await globExists('src/lib/*.mjs', root), true);
    assert.equal(await globExists('src/**/*.mjs', root), true);
  } finally {
    fsSync.rmSync(root, { recursive: true, force: true });
  }
});

test('globExists: glob sem nenhum arquivo casando → false', async () => {
  const root = tmpDir('ptr-glob-bad-');
  try {
    writeFile(nodePath.join(root, 'src', 'lib', 'a.mjs'), '// a');
    assert.equal(await globExists('src/lib/*.ts', root), false);
    assert.equal(await globExists('nao-existe/**/*.mjs', root), false);
  } finally {
    fsSync.rmSync(root, { recursive: true, force: true });
  }
});

test('globExists: casa só dentro de node_modules/ → false (ignore evita ponteiro morto passar como vivo — CTX-008)', async () => {
  const root = tmpDir('ptr-glob-nodemod-');
  try {
    // O alvo REAL (glob amplo ancorado na raiz) não existe fora de node_modules/;
    // sem `ignore`, walkDir desceria lá dentro e casaria — falso "vivo".
    writeFile(nodePath.join(root, 'node_modules', 'algum-pkg', 'index.mjs'), '// pkg');
    assert.equal(await globExists('**/*.mjs', root), false);
  } finally {
    fsSync.rmSync(root, { recursive: true, force: true });
  }
});

test('globExists: pattern vazio/nulo → false', async () => {
  const root = tmpDir('ptr-glob-empty-');
  try {
    assert.equal(await globExists('', root), false);
    assert.equal(await globExists(null, root), false);
  } finally {
    fsSync.rmSync(root, { recursive: true, force: true });
  }
});

// ─── earsIdExists ───────────────────────────────────────────────────────────

test('earsIdExists: id presente no conteúdo do ears.md → true', () => {
  assert.equal(earsIdExists('CTX-008', EARS_FIXTURE), true);
  assert.equal(earsIdExists('CTX-009', EARS_FIXTURE), true);
});

test('earsIdExists: id ausente no conteúdo do ears.md → false', () => {
  assert.equal(earsIdExists('CTX-999', EARS_FIXTURE), false);
});

test('earsIdExists: id ausente do earsContent vazio/nulo → false (nunca lança)', () => {
  assert.equal(earsIdExists('CTX-008', ''), false);
  assert.equal(earsIdExists('CTX-008', null), false);
  assert.equal(earsIdExists(null, EARS_FIXTURE), false);
});

test('earsIdExists: não casa por prefixo (CTX-08 não deve casar CTX-008)', () => {
  assert.equal(earsIdExists('CTX-08', EARS_FIXTURE), false);
});

// ─── resolvePointer ─────────────────────────────────────────────────────────

test('resolvePointer: PATH delega a pathExists', async () => {
  const root = tmpDir('ptr-resolve-path-');
  try {
    writeFile(nodePath.join(root, 'a.mjs'), 'x');
    assert.equal(await resolvePointer({ kind: SOURCE_KIND.PATH, ref: 'a.mjs' }, { root }), true);
    assert.equal(await resolvePointer({ kind: SOURCE_KIND.PATH, ref: 'b.mjs' }, { root }), false);
  } finally {
    fsSync.rmSync(root, { recursive: true, force: true });
  }
});

test('resolvePointer: GLOB delega a globExists', async () => {
  const root = tmpDir('ptr-resolve-glob-');
  try {
    writeFile(nodePath.join(root, 'src', 'x.mjs'), 'x');
    assert.equal(await resolvePointer({ kind: SOURCE_KIND.GLOB, ref: 'src/*.mjs' }, { root }), true);
    assert.equal(await resolvePointer({ kind: SOURCE_KIND.GLOB, ref: 'src/*.ts' }, { root }), false);
  } finally {
    fsSync.rmSync(root, { recursive: true, force: true });
  }
});

test('resolvePointer: EARS_ID delega a earsIdExists (via earsContent injetado)', async () => {
  assert.equal(
    await resolvePointer({ kind: SOURCE_KIND.EARS_ID, ref: 'CTX-008' }, { earsContent: EARS_FIXTURE }),
    true,
  );
  assert.equal(
    await resolvePointer({ kind: SOURCE_KIND.EARS_ID, ref: 'CTX-999' }, { earsContent: EARS_FIXTURE }),
    false,
  );
});

test('resolvePointer: kind não-ponteiro (fact/agent) → lança', async () => {
  await assert.rejects(
    resolvePointer({ kind: SOURCE_KIND.ISSUE_BODY, ref: 'x' }),
    /não é um ponteiro reconhecido/,
  );
  await assert.rejects(
    resolvePointer({ kind: 'bogus' }),
    /não é um ponteiro reconhecido/,
  );
});

// ─── validatePointerItem: invariante central CTX-008 ───────────────────────

test('validatePointerItem: ponteiro de PATH morto → sai stale:true (nunca válido)', async () => {
  const root = tmpDir('ptr-item-path-');
  try {
    const item = makeItem({ value: 'src/fantasma.mjs', source: { kind: SOURCE_KIND.PATH, ref: 'src/fantasma.mjs' } });
    const validated = await validatePointerItem(item, { root });
    assert.equal(validated.stale, true);
    assert.notEqual(validated, item); // cópia nova, original intocado
    assert.equal(item.stale, false);
  } finally {
    fsSync.rmSync(root, { recursive: true, force: true });
  }
});

test('validatePointerItem: ponteiro de PATH vivo → passa intocado (stale:false)', async () => {
  const root = tmpDir('ptr-item-path-ok-');
  try {
    writeFile(nodePath.join(root, 'src', 'real.mjs'), 'x');
    const item = makeItem({ value: 'src/real.mjs', source: { kind: SOURCE_KIND.PATH, ref: 'src/real.mjs' } });
    const validated = await validatePointerItem(item, { root });
    assert.equal(validated.stale, false);
  } finally {
    fsSync.rmSync(root, { recursive: true, force: true });
  }
});

test('validatePointerItem: ponteiro de GLOB morto → stale:true', async () => {
  const root = tmpDir('ptr-item-glob-');
  try {
    const item = makeItem({ value: 'src/**/*.rs', source: { kind: SOURCE_KIND.GLOB, ref: 'src/**/*.rs' } });
    const validated = await validatePointerItem(item, { root });
    assert.equal(validated.stale, true);
  } finally {
    fsSync.rmSync(root, { recursive: true, force: true });
  }
});

test('validatePointerItem: ponteiro de EARS_ID ausente → stale:true', async () => {
  const item = makeItem({ value: 'CTX-999', source: { kind: SOURCE_KIND.EARS_ID, ref: 'CTX-999' } });
  const validated = await validatePointerItem(item, { earsContent: EARS_FIXTURE });
  assert.equal(validated.stale, true);
});

test('validatePointerItem: ponteiro de EARS_ID presente → passa intocado', async () => {
  const item = makeItem({ value: 'CTX-008', source: { kind: SOURCE_KIND.EARS_ID, ref: 'CTX-008' } });
  const validated = await validatePointerItem(item, { earsContent: EARS_FIXTURE });
  assert.equal(validated.stale, false);
});

test('validatePointerItem: item não-ponteiro (fact/agent-assertion) passa intocado, nunca resolve contra fs', async () => {
  const fact = makeItem({ value: 'texto da issue', source: { kind: SOURCE_KIND.ISSUE_BODY } });
  const validatedFact = await validatePointerItem(fact, { root: '/caminho/que/nao/existe' });
  assert.equal(validatedFact.stale, false);
  assert.equal(validatedFact, fact); // nem cópia — devolve a mesma referência

  const assertion = makeItem({
    value: 'diário',
    source: { kind: SOURCE_KIND.JOURNAL_ENTRY, actorRole: 'implementor' },
  });
  const validatedAssertion = await validatePointerItem(assertion, {});
  assert.equal(validatedAssertion.stale, false);
});

// ─── validatePointersInSection / validatePointers: fim-a-fim no packet ─────

test('validatePointersInSection: marca só os ponteiros mortos da seção, preserva os vivos', async () => {
  const root = tmpDir('ptr-section-');
  try {
    writeFile(nodePath.join(root, 'src', 'real.mjs'), 'x');
    const vivo = makeItem({ value: 'src/real.mjs', source: { kind: SOURCE_KIND.PATH, ref: 'src/real.mjs' } });
    const morto = makeItem({ value: 'src/fantasma.mjs', source: { kind: SOURCE_KIND.PATH, ref: 'src/fantasma.mjs' } });
    const section = makeSection({ name: 'ponteiros', items: [vivo, morto], completeness: COMPLETENESS.AUTHORITATIVE });

    const validated = await validatePointersInSection(section, { root });
    assert.equal(validated.items[0].stale, false);
    assert.equal(validated.items[1].stale, true);
    assert.equal(validated.completeness, COMPLETENESS.AUTHORITATIVE); // TG-05 não decide completude
    assert.ok(Object.isFrozen(validated));
  } finally {
    fsSync.rmSync(root, { recursive: true, force: true });
  }
});

test('validatePointers: ponteiro morto nunca é injetado como válido no packet final', async () => {
  const root = tmpDir('ptr-packet-');
  try {
    writeFile(nodePath.join(root, 'src', 'real.mjs'), 'x');
    const vivoPath = makeItem({ value: 'src/real.mjs', source: { kind: SOURCE_KIND.PATH, ref: 'src/real.mjs' } });
    const mortoPath = makeItem({ value: 'src/fantasma.mjs', source: { kind: SOURCE_KIND.PATH, ref: 'src/fantasma.mjs' } });
    const vivoEars = makeItem({ value: 'CTX-008', source: { kind: SOURCE_KIND.EARS_ID, ref: 'CTX-008' } });
    const mortoEars = makeItem({ value: 'CTX-999', source: { kind: SOURCE_KIND.EARS_ID, ref: 'CTX-999' } });
    const fato = makeItem({ value: 'corpo da issue', source: { kind: SOURCE_KIND.ISSUE_BODY } });

    const secao = makeSection({
      name: 'briefing',
      items: [vivoPath, mortoPath, vivoEars, mortoEars, fato],
      completeness: COMPLETENESS.AUTHORITATIVE,
    });
    const packet = makeContextPacket({ ref: 'owner/repo#50', sections: [secao] });

    const validated = await validatePointers(packet, { root, earsContent: EARS_FIXTURE });

    const byValue = Object.fromEntries(validated.sections[0].items.map((i) => [i.value, i]));
    assert.equal(byValue['src/real.mjs'].stale, false);
    assert.equal(byValue['src/fantasma.mjs'].stale, true);
    assert.equal(byValue['CTX-008'].stale, false);
    assert.equal(byValue['CTX-999'].stale, true);
    assert.equal(byValue['corpo da issue'].stale, false);

    // nenhum ponteiro morto aparece como stale:false em lugar nenhum do packet
    const mortosAindaValidos = validated.sections
      .flatMap((s) => s.items)
      .filter((i) => (i.value === 'src/fantasma.mjs' || i.value === 'CTX-999') && i.stale === false);
    assert.deepEqual(mortosAindaValidos, []);

    // o packet original não foi mutado (imutabilidade preservada)
    assert.equal(packet.sections[0].items[1].stale, false);
  } finally {
    fsSync.rmSync(root, { recursive: true, force: true });
  }
});

test('validatePointers: preserva ref/generatedAt/etag/verdicts do packet original', async () => {
  const secao = makeSection({ name: 'sec', items: [], completeness: COMPLETENESS.MISSING });
  // verdict NÃO-default: se `verdicts` fosse descartado na reconstrução de
  // validatePointers, `validated.verdicts` cairia no default `[]` e a
  // asserção abaixo distinguiria isso de `packet.verdicts` (não-vazio) —
  // com o packet original sem verdict, [] === [] passaria mesmo sem carry-through.
  const verdict = makeVerdict({ verdict: 'needs_fixes', cycle: 1 });
  const packet = makeContextPacket({
    ref: 'owner/repo#50',
    sections: [secao],
    generatedAt: '2026-01-01T00:00:00.000Z',
    etag: 'W/"abc"',
    verdicts: [verdict],
  });
  const validated = await validatePointers(packet, {});
  assert.equal(validated.ref, packet.ref);
  assert.equal(validated.generatedAt, packet.generatedAt);
  assert.equal(validated.etag, packet.etag);
  assert.deepEqual(validated.verdicts, packet.verdicts);
});
