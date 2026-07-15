/**
 * test/context-read.test.mjs — readContext: montagem degradável do ContextPacket (TG-04/CTX-007)
 *
 * Foco: `readContext` junta body+journal+reviews+spec via `Promise.allSettled` —
 * a falha de UMA fonte (rate-limit, rede) degrada SÓ a seção correspondente
 * (`best-effort`/`missing`), nunca `authoritative`; as demais seções seguem
 * íntegras. Zero rede — gateway 100% fake (seam injetável, padrão de journal.mjs).
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  readContext,
  parseRef,
  extractSpecPointers,
  extractJournalItems,
  extractReviewItems,
} from '../src/github/lib/context-read.mjs';
import { COMPLETENESS, PROVENANCE } from '../src/lib/context/packet.mjs';
import { clearCache } from '../src/lib/cache.mjs';

const REF = 'acme/repo#49';

// ─── Fixtures ───────────────────────────────────────────────────────────────

const RICH_BODY = [
  '<!-- prismanage:spec spec=context-layer tg=TG-04 -->',
  'Sub-issue de #45 para a feature `context-layer`.',
  '',
  '**Tarefa:** TG-04 — readContext',
  '',
  '## Spec',
  '- PRD: docs/especificacoes/context-layer/prd.md',
  '- Tasks: docs/especificacoes/context-layer/tasks.md',
].join('\n');

function richGateway(overrides = {}) {
  return {
    fetchBody: async () => RICH_BODY,
    fetchJournal: async () => [
      { date: '2026-07-13', time: '10:00', stage: 'implementing', actor: 'implementor · sonnet', url: 'https://x/1' },
    ],
    fetchReviews: async () => [
      { cycle: 1, verdict: 'needs_fixes', signature: 'pr-reviewer · opus', url: 'https://x/2' },
    ],
    fetchSpec: async () => [
      { label: 'PRD', path: 'docs/especificacoes/context-layer/prd.md' },
      { label: 'Tasks', path: 'docs/especificacoes/context-layer/tasks.md' },
    ],
    ...overrides,
  };
}

function sectionByName(packet, name) {
  return packet.sections.find((s) => s.name === name);
}

// ─── parseRef ───────────────────────────────────────────────────────────────

test('parseRef: extrai owner/repo/issueNumber de "owner/repo#123"', () => {
  assert.deepEqual(parseRef('acme/repo#49'), { owner: 'acme', repo: 'repo', issueNumber: 49 });
});

test('parseRef: ref malformado lança', () => {
  assert.throws(() => parseRef('nao-e-um-ref'), /ref inválido/);
  assert.throws(() => parseRef(''), /ref inválido/);
});

// ─── extractSpecPointers ────────────────────────────────────────────────────

test('extractSpecPointers: extrai bullets da seção ## Spec', () => {
  assert.deepEqual(extractSpecPointers(RICH_BODY), [
    { label: 'PRD', path: 'docs/especificacoes/context-layer/prd.md' },
    { label: 'Tasks', path: 'docs/especificacoes/context-layer/tasks.md' },
  ]);
});

test('extractSpecPointers: sem seção ## Spec → []', () => {
  assert.deepEqual(extractSpecPointers('corpo qualquer sem spec'), []);
});

test('extractSpecPointers: para no próximo heading', () => {
  const body = ['## Spec', '- PRD: a/b.md', '## Outra seção', '- Ignorado: c/d.md'].join('\n');
  assert.deepEqual(extractSpecPointers(body), [{ label: 'PRD', path: 'a/b.md' }]);
});

// ─── extractJournalItems ────────────────────────────────────────────────────

test('extractJournalItems: ignora comentários sem marker de diário', () => {
  assert.deepEqual(extractJournalItems([{ body: 'comentário qualquer', html_url: 'https://x/0' }]), []);
});

test('extractJournalItems: extrai entradas com url do comentário de origem', () => {
  const journalBody = [
    '## 📓 Diário de implementação',
    '<!-- prismanage:journal -->',
    '',
    '### 2026-07-14 10:00 · implementing · implementor · sonnet',
    'fez algo',
    '',
  ].join('\n');
  const items = extractJournalItems([{ body: journalBody, html_url: 'https://x/1' }]);
  assert.equal(items.length, 1);
  assert.equal(items[0].stage, 'implementing');
  assert.equal(items[0].actor, 'implementor · sonnet');
  assert.equal(items[0].url, 'https://x/1');
});

// ─── extractReviewItems ──────────────────────────────────────────────────────

test('extractReviewItems: extrai cycle/verdict/signature de review assinado', () => {
  const body = '## 🔍 Review c1 — pr-reviewer · opus — needs_fixes\n<!-- prismanage:review c1 -->\n\nachados';
  assert.deepEqual(
    extractReviewItems([{ body, html_url: 'https://x/2' }]),
    [{ cycle: 1, verdict: 'needs_fixes', signature: 'pr-reviewer · opus', url: 'https://x/2' }],
  );
});

test('extractReviewItems: marker presente mas header não-parseável é descartado (conservador)', () => {
  assert.deepEqual(
    extractReviewItems([{ body: 'texto qualquer sem header\n<!-- prismanage:review c1 -->' }]),
    [],
  );
});

test('extractReviewItems: ordena por ciclo', () => {
  const c2 = '## 🔍 Review c2 — pr-reviewer · opus — approve\n<!-- prismanage:review c2 -->';
  const c1 = '## 🔍 Review c1 — pr-reviewer · opus — needs_fixes\n<!-- prismanage:review c1 -->';
  const items = extractReviewItems([{ body: c2 }, { body: c1 }]);
  assert.deepEqual(items.map((i) => i.cycle), [1, 2]);
});

// ─── readContext: caminho feliz ─────────────────────────────────────────────

test('readContext: caminho feliz — todas as fontes ok → packet completo/coerente', async () => {
  const packet = await readContext(REF, richGateway());
  assert.equal(packet.ref, REF);
  for (const name of ['body', 'journal', 'reviews', 'spec']) {
    const section = sectionByName(packet, name);
    assert.ok(section, `seção "${name}" ausente`);
    assert.equal(section.completeness, COMPLETENESS.AUTHORITATIVE, `seção "${name}" deveria ser authoritative`);
    assert.ok(section.items.length > 0, `seção "${name}" deveria ter items`);
  }
  assert.equal(packet.verdicts.length, 1);
  assert.equal(packet.verdicts[0].verdict, 'needs_fixes');
  assert.equal(packet.verdicts[0].cycle, 1);
  assert.equal(packet.verdicts[0].ref, REF);
});

test('readContext: item de journal com actor → agent-assertion (não-verificado)', async () => {
  const packet = await readContext(REF, richGateway());
  const item = sectionByName(packet, 'journal').items[0];
  assert.equal(item.provenance, PROVENANCE.AGENT_ASSERTION);
  assert.equal(item.verified, false);
});

test('readContext: entrada de diário SEM actor (humano editou à mão) → fact verificado', async () => {
  const gateway = richGateway({
    fetchJournal: async () => [{ date: '2026-07-14', time: null, stage: 'nota', actor: null, url: null }],
  });
  const packet = await readContext(REF, gateway);
  const item = sectionByName(packet, 'journal').items[0];
  assert.equal(item.provenance, PROVENANCE.FACT);
  assert.equal(item.verified, true);
});

test('readContext: item de review é sempre agent-assertion (assinado)', async () => {
  const packet = await readContext(REF, richGateway());
  const item = sectionByName(packet, 'reviews').items[0];
  assert.equal(item.provenance, PROVENANCE.AGENT_ASSERTION);
  assert.equal(item.verified, false);
});

test('readContext: item de spec é pointer (verified, ref = path)', async () => {
  const packet = await readContext(REF, richGateway());
  const item = sectionByName(packet, 'spec').items[0];
  assert.equal(item.provenance, PROVENANCE.POINTER);
  assert.equal(item.verified, true);
  assert.equal(item.source.ref, item.value);
});

test('readContext: item de body é fact', async () => {
  const packet = await readContext(REF, richGateway());
  const item = sectionByName(packet, 'body').items[0];
  assert.equal(item.provenance, PROVENANCE.FACT);
  assert.equal(item.verified, true);
});

// ─── readContext: CTX-007 — degradação por seção (núcleo do TG-04) ──────────

const SOURCES = ['body', 'journal', 'reviews', 'spec'];
const FETCHER_BY_SOURCE = {
  body: 'fetchBody',
  journal: 'fetchJournal',
  reviews: 'fetchReviews',
  spec: 'fetchSpec',
};

for (const failing of SOURCES) {
  test(`readContext: rate-limit em "${failing}" degrada SÓ essa seção — as outras seguem authoritative`, async () => {
    const gateway = richGateway({
      [FETCHER_BY_SOURCE[failing]]: async () => { throw new Error('rate limit exceeded (403)'); },
    });
    const packet = await readContext(REF, gateway);

    const failedSection = sectionByName(packet, failing);
    assert.notEqual(failedSection.completeness, COMPLETENESS.AUTHORITATIVE, `"${failing}" não deveria ficar authoritative`);
    assert.equal(failedSection.items.length, 0, `"${failing}" não deveria ter items depois da falha`);

    for (const other of SOURCES.filter((s) => s !== failing)) {
      const section = sectionByName(packet, other);
      assert.equal(section.completeness, COMPLETENESS.AUTHORITATIVE, `"${other}" deveria seguir authoritative`);
    }
  });
}

test('readContext: rejeição de Promise (não throw síncrono) também degrada só a seção', async () => {
  const gateway = richGateway({ fetchReviews: () => Promise.reject(new Error('403 rate limit')) });
  const packet = await readContext(REF, gateway);
  assert.notEqual(sectionByName(packet, 'reviews').completeness, COMPLETENESS.AUTHORITATIVE);
  assert.equal(sectionByName(packet, 'body').completeness, COMPLETENESS.AUTHORITATIVE);
  assert.equal(sectionByName(packet, 'journal').completeness, COMPLETENESS.AUTHORITATIVE);
  assert.equal(sectionByName(packet, 'spec').completeness, COMPLETENESS.AUTHORITATIVE);
});

test('readContext: fetcher que lança SINCRONAMENTE (sem async) ainda degrada só a seção', async () => {
  const gateway = richGateway({
    fetchSpec: () => { throw new Error('boom síncrono'); }, // não-async: lança antes de qualquer await
  });
  const packet = await readContext(REF, gateway);
  assert.notEqual(sectionByName(packet, 'spec').completeness, COMPLETENESS.AUTHORITATIVE);
  assert.equal(sectionByName(packet, 'body').completeness, COMPLETENESS.AUTHORITATIVE);
  assert.equal(sectionByName(packet, 'journal').completeness, COMPLETENESS.AUTHORITATIVE);
  assert.equal(sectionByName(packet, 'reviews').completeness, COMPLETENESS.AUTHORITATIVE);
});

test('readContext: fonte "reviews" falha → packet.verdicts fica vazio (não inventa verdict)', async () => {
  const gateway = richGateway({ fetchReviews: async () => { throw new Error('boom'); } });
  const packet = await readContext(REF, gateway);
  assert.deepEqual(packet.verdicts, []);
});

// ─── Regressão: review com ciclo malformado NÃO derruba o packet (review c1 #74) ─
//
// Bug: `.map(makeVerdict)` rodava FORA de qualquer settle/try-catch — um review
// com `cycle: 0` (marker `c0` corrompido, inatingível hoje via `sync review`,
// que exige --cycle >= 1) fazia `makeVerdict` lançar e o `readContext` INTEIRO
// rejeitar, derrubando body/journal/spec que estavam íntegros. Fix: a seção
// "reviews" + verdicts são construídos juntos e sob guarda (buildReviewsOutcome)
// — um dado corrompido degrada SÓ essa seção, nunca o packet inteiro.

test('extractReviewItems: descarta ciclo < 1 (alinhado ao contrato de makeVerdict)', () => {
  const c0 = '## 🔍 Review c0 — pr-reviewer · opus — approve\n<!-- prismanage:review c0 -->';
  assert.deepEqual(extractReviewItems([{ body: c0 }]), []);
});

test('readContext: review com ciclo malformado (c0) NÃO derruba o packet — reviews degrada, outras seguem authoritative', async () => {
  const gateway = richGateway({
    // Simula dado corrompido chegando direto do gateway (bypassa extractReviewItems,
    // que já filtraria cycle<1 no caminho de produção) — defesa em profundidade.
    fetchReviews: async () => [{ cycle: 0, verdict: 'approve', signature: 'pr-reviewer · opus', url: null }],
  });

  const packet = await readContext(REF, gateway);

  const reviews = sectionByName(packet, 'reviews');
  assert.notEqual(reviews.completeness, COMPLETENESS.AUTHORITATIVE, 'reviews não deveria ficar authoritative com dado corrompido');
  assert.equal(reviews.items.length, 0);
  assert.deepEqual(packet.verdicts, [], 'não deveria inventar verdict do ciclo malformado');

  assert.equal(sectionByName(packet, 'body').completeness, COMPLETENESS.AUTHORITATIVE);
  assert.equal(sectionByName(packet, 'journal').completeness, COMPLETENESS.AUTHORITATIVE);
  assert.equal(sectionByName(packet, 'spec').completeness, COMPLETENESS.AUTHORITATIVE);
});

test('readContext: lote misto de reviews (1 válido c1 + 1 corrompido c0) — all-or-nothing: descarta o LOTE inteiro, não só o corrompido', async () => {
  const gateway = richGateway({
    // Bypassa extractReviewItems de propósito (dado bruto do gateway) para provar
    // que buildReviewsOutcome é all-or-nothing: um fixture com 1 review VÁLIDO
    // distingue de um hipotético "skip parcial" (que manteria o c1 e só descartaria
    // o c0) — aqui nem o c1 sobrevive.
    fetchReviews: async () => [
      { cycle: 1, verdict: 'approve', signature: 'pr-reviewer · opus', url: null },
      { cycle: 0, verdict: 'approve', signature: 'pr-reviewer · opus', url: null },
    ],
  });

  const packet = await readContext(REF, gateway);

  const reviews = sectionByName(packet, 'reviews');
  assert.notEqual(reviews.completeness, COMPLETENESS.AUTHORITATIVE);
  assert.equal(reviews.items.length, 0, 'nem o review c1 (válido) deveria sobreviver — all-or-nothing');
  assert.deepEqual(packet.verdicts, [], 'o verdict válido (c1) também é descartado, não só o corrompido (c0)');
});

test('readContext: fonte resolvida mas VAZIA nunca é authoritative (missing, não mentira)', async () => {
  const gateway = richGateway({ fetchJournal: async () => [] });
  const packet = await readContext(REF, gateway);
  const journal = sectionByName(packet, 'journal');
  assert.equal(journal.completeness, COMPLETENESS.MISSING);
  assert.equal(sectionByName(packet, 'body').completeness, COMPLETENESS.AUTHORITATIVE);
});

test('readContext: body em branco (só whitespace) → seção missing', async () => {
  const gateway = richGateway({ fetchBody: async () => '   ' });
  const packet = await readContext(REF, gateway);
  assert.equal(sectionByName(packet, 'body').completeness, COMPLETENESS.MISSING);
});

test('readContext: ref inválido sem gateway explícito → rejeita (não trava o processo)', async () => {
  await assert.rejects(() => readContext('nao-e-ref'), /ref inválido/);
});

// ─── defaultGateway (fiação de produção): via execRESTAsync mockado ─────────
//
// Todos os testes acima injetam gateway fake — nunca exercitam defaultGateway/
// defaultGatewayForRef (a fiação real fonte→extrator, a memoização por closure
// issuePromise/commentsPromise, e os guards `rows?.[0] ?? {}` / `.body ?? ''`).
// Aqui mockamos globalThis.fetch (mesmo padrão de test/transport.test.mjs) e
// chamamos readContext(ref) SEM gateway — travando que body/spec vêm do GET da
// ISSUE e journal/reviews vêm do GET de COMENTÁRIOS (uma regressão trocando
// fetchJournal↔fetchReviews, por exemplo, quebraria os asserts de conteúdo).

// GITHUB_TOKEN é setado/restaurado DENTRO do try/finally de cada teste (não no
// topo do módulo): requireToken() só é chamado quando o teste efetivamente
// executa (assíncrono, depois de todo o módulo já ter sido avaliado) — setar e
// já reverter no topo do arquivo apagaria o env ANTES do teste rodar.
const _originalFetch = globalThis.fetch;

function fakeJsonResponse(payload) {
  return {
    ok: true,
    status: 200,
    headers: { get: () => null }, // sem Link header -> paginação encerra na 1a página
    json: async () => payload,
    text: async () => JSON.stringify(payload),
  };
}

/**
 * Roda `fn` com `globalThis.fetch` trocado por `fetchImpl` e GITHUB_TOKEN
 * garantido (evita spawn de `gh auth token`); restaura ambos no finally,
 * mesmo se `fn` lançar.
 * @param {(url: string) => Promise<object>} fetchImpl
 * @param {() => Promise<void>} fn
 */
async function withMockedFetch(fetchImpl, fn) {
  const originalToken = process.env.GITHUB_TOKEN;
  process.env.GITHUB_TOKEN = process.env.GITHUB_TOKEN || 'test-token-placeholder';
  globalThis.fetch = fetchImpl;
  clearCache(); // packet cacheado por teste anterior (mesma ref) não pode servir este teste
  try {
    await fn();
  } finally {
    clearCache(); // packet montado com fetch mockado não pode vazar para testes seguintes
    globalThis.fetch = _originalFetch;
    if (originalToken === undefined) delete process.env.GITHUB_TOKEN;
    else process.env.GITHUB_TOKEN = originalToken;
  }
}

test('defaultGateway (execRESTAsync mockado): body/spec vêm da ISSUE; journal/reviews vêm dos COMENTÁRIOS', async () => {
  const journalCommentBody = [
    '## 📓 Diário de implementação',
    '<!-- prismanage:journal -->',
    '',
    '### 2026-07-14 10:00 · implementing · implementor · sonnet',
    'fez algo',
    '',
  ].join('\n');
  const reviewCommentBody = '## 🔍 Review c1 — pr-reviewer · opus — approve\n<!-- prismanage:review c1 -->\n\nok';

  await withMockedFetch(
    async (url) => {
      const u = String(url);
      if (u.includes('/comments')) {
        return fakeJsonResponse([
          { id: 1, body: journalCommentBody, html_url: 'https://x/journal' },
          { id: 2, body: reviewCommentBody, html_url: 'https://x/review' },
        ]);
      }
      return fakeJsonResponse({ body: RICH_BODY }); // GET /issues/49 — objeto único, não array
    },
    async () => {
      const packet = await readContext('acme/repo#49');

      // body vem do GET da issue (não dos comentários)
      const body = sectionByName(packet, 'body');
      assert.equal(body.completeness, COMPLETENESS.AUTHORITATIVE);
      assert.equal(body.items[0].value, RICH_BODY);

      // spec também vem do GET da issue (parseia a seção ## Spec do MESMO body)
      const spec = sectionByName(packet, 'spec');
      assert.deepEqual(spec.items.map((i) => i.value), [
        'docs/especificacoes/context-layer/prd.md',
        'docs/especificacoes/context-layer/tasks.md',
      ]);

      // journal vem dos COMENTÁRIOS — exatamente 1 item, com o conteúdo do parser de diário
      // (não do parser de review — travaria uma troca fetchJournal↔fetchReviews)
      const journal = sectionByName(packet, 'journal');
      assert.equal(journal.items.length, 1);
      assert.match(journal.items[0].value, /implementing/);

      // reviews vem dos COMENTÁRIOS — exatamente 1 item, com o conteúdo do parser de review
      const reviews = sectionByName(packet, 'reviews');
      assert.equal(reviews.items.length, 1);
      assert.match(reviews.items[0].value, /approve/);
      assert.equal(packet.verdicts.length, 1);
      assert.equal(packet.verdicts[0].cycle, 1);
      assert.equal(packet.verdicts[0].verdict, 'approve');
    },
  );
});

test('defaultGateway (execRESTAsync mockado): issue e comentários vazios — guards não lançam, todas as seções degradam pra missing', async () => {
  await withMockedFetch(
    async (url) => {
      const u = String(url);
      if (u.includes('/comments')) return fakeJsonResponse([]); // sem comentários
      return fakeJsonResponse([]); // GET de issue retornando array vazio -> exercita `rows?.[0] ?? {}`
    },
    async () => {
      const packet = await readContext('acme/repo#49'); // não deve lançar (guards cobrem issue vazia)
      for (const name of ['body', 'journal', 'reviews', 'spec']) {
        assert.equal(sectionByName(packet, name).completeness, COMPLETENESS.MISSING, `"${name}" deveria degradar pra missing`);
      }
      assert.deepEqual(packet.verdicts, []);
    },
  );
});
