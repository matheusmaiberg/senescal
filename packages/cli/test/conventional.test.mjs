/**
 * test/conventional.test.mjs — funções puras de conventional commits (node --test)
 *
 * Cobre: parseCommitLine, parseCommits, computeBump, nextVersion,
 * nextPrereleaseVersion, renderChangelogSection, prependChangelog.
 *
 * Execute: node --test test/conventional.test.mjs
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  parseCommitLine,
  parseCommits,
  computeBump,
  nextVersion,
  nextPrereleaseVersion,
  renderChangelogSection,
  prependChangelog,
  extractChangelogSection,
  extractChangelogRange,
} from '../src/release/lib/conventional.mjs';
import { frontmatterVersion } from '../src/lib/agent-versioning.mjs';

// ─── parseCommitLine ─────────────────────────────────────────────────────────

test('parseCommitLine: conventional com scope', () => {
  const r = parseCommitLine('abc1234 feat(auth): add login');
  assert.deepEqual(r, {
    hash: 'abc1234',
    type: 'feat',
    scope: 'auth',
    breaking: false,
    subject: 'add login',
  });
});

test('parseCommitLine: conventional sem scope', () => {
  const r = parseCommitLine('abc1234 fix: typo');
  assert.deepEqual(r, {
    hash: 'abc1234',
    type: 'fix',
    scope: null,
    breaking: false,
    subject: 'typo',
  });
});

test('parseCommitLine: breaking com ! sem scope', () => {
  const r = parseCommitLine('abc1234 feat!: drop legacy');
  assert.deepEqual(r, {
    hash: 'abc1234',
    type: 'feat',
    scope: null,
    breaking: true,
    subject: 'drop legacy',
  });
});

test('parseCommitLine: breaking com scope e !', () => {
  const r = parseCommitLine('abc1234 feat(api)!: drop v1');
  assert.deepEqual(r, {
    hash: 'abc1234',
    type: 'feat',
    scope: 'api',
    breaking: true,
    subject: 'drop v1',
  });
});

test('parseCommitLine: linha não-conventional → type null, subject preservado', () => {
  const r = parseCommitLine('abc1234 just a message');
  assert.deepEqual(r, {
    hash: 'abc1234',
    type: null,
    scope: null,
    breaking: false,
    subject: 'just a message',
  });
});

test('parseCommitLine: linha inválida (sem hash) → null', () => {
  assert.equal(parseCommitLine('just a message'), null);
});

test('parseCommitLine: string vazia → null', () => {
  assert.equal(parseCommitLine(''), null);
});

test('parseCommitLine: null → null', () => {
  assert.equal(parseCommitLine(null), null);
});

test('parseCommitLine: hash de 7 chars é aceito', () => {
  const r = parseCommitLine('abc1234 feat: test');
  assert.equal(r?.hash, 'abc1234');
  assert.equal(r?.type, 'feat');
});

test('parseCommitLine: hash de 40 chars (SHA completo) é aceito', () => {
  const fullSha = 'a'.repeat(40);
  const r = parseCommitLine(`${fullSha} feat: test`);
  assert.equal(r?.hash, fullSha);
});

test('parseCommitLine: type em maiúsculas é normalizado para minúsculas', () => {
  const r = parseCommitLine('abc1234 FEAT: test');
  assert.equal(r?.type, 'feat');
});

test('parseCommitLine: leading/trailing whitespace na linha é ignorado', () => {
  const r = parseCommitLine('  abc1234 fix: trim me  ');
  assert.equal(r?.type, 'fix');
  assert.equal(r?.subject, 'trim me');
});

// ─── parseCommits ────────────────────────────────────────────────────────────

test('parseCommits: multilinha com linhas vazias', () => {
  const log = 'abc1234 feat: foo\n\ndef5678 fix: bar\n\n';
  const commits = parseCommits(log);
  assert.equal(commits.length, 2);
  assert.equal(commits[0].type, 'feat');
  assert.equal(commits[0].subject, 'foo');
  assert.equal(commits[1].type, 'fix');
  assert.equal(commits[1].subject, 'bar');
});

test('parseCommits: string vazia → []', () => {
  assert.deepEqual(parseCommits(''), []);
});

test('parseCommits: null → []', () => {
  assert.deepEqual(parseCommits(null), []);
});

test('parseCommits: linhas inválidas são filtradas', () => {
  const log = 'abc1234 feat: ok\ninvalid line without hash\ndef5678 fix: also ok';
  const commits = parseCommits(log);
  assert.equal(commits.length, 2);
});

test('parseCommits: CRLF (\r\n) é tratado corretamente', () => {
  const log = 'abc1234 feat: foo\r\ndef5678 fix: bar';
  const commits = parseCommits(log);
  assert.equal(commits.length, 2);
  assert.equal(commits[0].subject, 'foo');
  assert.equal(commits[1].subject, 'bar');
});

// ─── computeBump ─────────────────────────────────────────────────────────────

test('computeBump: [] → null', () => {
  assert.equal(computeBump([]), null);
});

test('computeBump: breaking → major', () => {
  assert.equal(computeBump([{ type: 'fix', breaking: true }]), 'major');
});

test('computeBump: feat sem breaking → minor', () => {
  assert.equal(computeBump([{ type: 'feat', breaking: false }]), 'minor');
});

test('computeBump: só fix → patch', () => {
  assert.equal(computeBump([{ type: 'fix', breaking: false }]), 'patch');
});

test('computeBump: só chore → patch', () => {
  assert.equal(computeBump([{ type: 'chore', breaking: false }]), 'patch');
});

test('computeBump: feat+fix → minor (feat vence)', () => {
  assert.equal(
    computeBump([
      { type: 'fix', breaking: false },
      { type: 'feat', breaking: false },
    ]),
    'minor',
  );
});

test('computeBump: breaking vence feat → major', () => {
  assert.equal(
    computeBump([
      { type: 'feat', breaking: false },
      { type: 'fix', breaking: true },
    ]),
    'major',
  );
});

// ─── nextVersion ─────────────────────────────────────────────────────────────

test('nextVersion: patch incrementa Z', () => {
  assert.equal(nextVersion('1.2.3', 'patch'), '1.2.4');
});

test('nextVersion: minor incrementa Y e zera Z', () => {
  assert.equal(nextVersion('1.2.3', 'minor'), '1.3.0');
});

test('nextVersion: major incrementa X e zera Y.Z', () => {
  assert.equal(nextVersion('1.2.3', 'major'), '2.0.0');
});

test('nextVersion: 0.x — major vira minor (convenção instável)', () => {
  assert.equal(nextVersion('0.1.3', 'major'), '0.2.0');
});

test('nextVersion: 0.x — minor incrementa Y normalmente', () => {
  assert.equal(nextVersion('0.1.3', 'minor'), '0.2.0');
});

test('nextVersion: 0.x — patch incrementa Z', () => {
  assert.equal(nextVersion('0.1.3', 'patch'), '0.1.4');
});

test('nextVersion: versão com sufixo -rc usa a base (ignora pré-release)', () => {
  assert.equal(nextVersion('1.2.3-rc.0', 'patch'), '1.2.4');
});

test('nextVersion: versão com sufixo -rc.N minor incrementa Y', () => {
  assert.equal(nextVersion('1.2.3-rc.2', 'minor'), '1.3.0');
});

test('nextVersion: versão inválida lança erro', () => {
  assert.throws(() => nextVersion('invalid', 'patch'), /Versão atual não é semver/);
});

test('nextVersion: versão com apenas 2 partes lança erro', () => {
  assert.throws(() => nextVersion('1.2', 'patch'), /Versão atual não é semver/);
});

// ─── nextPrereleaseVersion ───────────────────────────────────────────────────

test('nextPrereleaseVersion: de estável → próxima-rc.0 (patch bump)', () => {
  assert.equal(nextPrereleaseVersion('1.2.3', 'patch'), '1.2.4-rc.0');
});

test('nextPrereleaseVersion: de estável → próxima-rc.0 (minor bump)', () => {
  assert.equal(nextPrereleaseVersion('1.2.3', 'minor'), '1.3.0-rc.0');
});

test('nextPrereleaseVersion: de estável → próxima-rc.0 (major bump)', () => {
  assert.equal(nextPrereleaseVersion('1.2.3', 'major'), '2.0.0-rc.0');
});

test('nextPrereleaseVersion: de rc.0 → incrementa N (rc.1)', () => {
  assert.equal(nextPrereleaseVersion('1.2.3-rc.0', 'minor'), '1.2.3-rc.1');
});

test('nextPrereleaseVersion: de rc.N → incrementa N+1', () => {
  assert.equal(nextPrereleaseVersion('1.3.0-rc.2', 'patch'), '1.3.0-rc.3');
});

test('nextPrereleaseVersion: de rc — bump diferente é ignorado, base mantida', () => {
  // Quando já está em rc, o bump é ignorado — apenas incrementa N na mesma base
  assert.equal(nextPrereleaseVersion('1.3.0-rc.2', 'major'), '1.3.0-rc.3');
});

// ─── renderChangelogSection ───────────────────────────────────────────────────

test('renderChangelogSection: header com versão e data', () => {
  const section = renderChangelogSection('0.1.0', '2026-01-01', []);
  assert.ok(section.startsWith('## v0.1.0 — 2026-01-01'));
});

test('renderChangelogSection: BREAKING aparece primeiro', () => {
  const commits = [
    { hash: 'abc1234567', type: 'feat', scope: null, breaking: false, subject: 'add thing' },
    { hash: 'bbb2345678', type: 'fix', scope: null, breaking: true, subject: 'drop legacy' },
  ];
  const section = renderChangelogSection('1.0.0', '2026-01-01', commits);
  const breakingPos = section.indexOf('⚠ BREAKING');
  const featPos = section.indexOf('Features');
  assert.ok(breakingPos < featPos, 'BREAKING deve aparecer antes de Features');
});

test('renderChangelogSection: scope aparece em negrito no item', () => {
  const commits = [
    { hash: 'abc1234567', type: 'feat', scope: 'auth', breaking: false, subject: 'add login' },
  ];
  const section = renderChangelogSection('0.2.0', '2026-01-01', commits);
  assert.ok(section.includes('**auth**: add login'), 'scope deve estar em negrito');
});

test('renderChangelogSection: hash é truncado para 7 chars', () => {
  const commits = [
    { hash: 'abc1234567890', type: 'fix', scope: null, breaking: false, subject: 'bug fix' },
  ];
  const section = renderChangelogSection('0.1.1', '2026-01-01', commits);
  assert.ok(section.includes('(abc1234)'), 'hash deve ter 7 chars');
  assert.ok(!section.includes('abc12345678'), 'hash longo não deve aparecer');
});

test('renderChangelogSection: hash com exatamente 7 chars é mantido inteiro', () => {
  const commits = [
    { hash: 'abc1234', type: 'fix', scope: null, breaking: false, subject: 'bug fix' },
  ];
  const section = renderChangelogSection('0.1.1', '2026-01-01', commits);
  assert.ok(section.includes('(abc1234)'));
});

test('renderChangelogSection: commits de tipo desconhecido caem em "Outros"', () => {
  const commits = [
    { hash: 'abc1234567', type: 'unknown', scope: null, breaking: false, subject: 'weird commit' },
  ];
  const section = renderChangelogSection('0.1.0', '2026-01-01', commits);
  assert.ok(section.includes('### Outros'), 'tipo desconhecido vai para seção Outros');
  assert.ok(section.includes('weird commit'));
});

test('renderChangelogSection: seções vazias são omitidas', () => {
  const commits = [
    { hash: 'abc1234567', type: 'fix', scope: null, breaking: false, subject: 'typo' },
  ];
  const section = renderChangelogSection('0.1.1', '2026-01-01', commits);
  assert.ok(!section.includes('Features'), 'Features não deve aparecer se vazia');
  assert.ok(!section.includes('BREAKING'), 'BREAKING não deve aparecer se vazia');
});

test('renderChangelogSection: agrupa múltiplos commits por seção', () => {
  const commits = [
    { hash: 'abc1234567', type: 'feat', scope: 'auth', breaking: false, subject: 'add login' },
    { hash: 'def5678901', type: 'fix', scope: null, breaking: false, subject: 'typo fix' },
    { hash: 'bbb2345678', type: 'feat', scope: null, breaking: true, subject: 'drop legacy API' },
    { hash: 'ccc3456789', type: 'unknown', scope: null, breaking: false, subject: 'weird commit' },
    { hash: 'eee4567890', type: 'chore', scope: null, breaking: false, subject: 'update deps' },
  ];
  const section = renderChangelogSection('1.0.0', '2026-01-01', commits);
  // Ordem: BREAKING, Features, Fixes, Chores, Outros
  const breakingIdx = section.indexOf('⚠ BREAKING');
  const featIdx = section.indexOf('Features');
  const fixIdx = section.indexOf('Fixes');
  const choresIdx = section.indexOf('Chores');
  const outrosIdx = section.indexOf('Outros');
  assert.ok(breakingIdx < featIdx, 'BREAKING < Features');
  assert.ok(featIdx < fixIdx, 'Features < Fixes');
  assert.ok(fixIdx < choresIdx, 'Fixes < Chores');
  assert.ok(choresIdx < outrosIdx, 'Chores < Outros');
});

test('renderChangelogSection: item sem scope não tem prefixo em negrito', () => {
  const commits = [
    { hash: 'abc1234567', type: 'fix', scope: null, breaking: false, subject: 'typo fix' },
  ];
  const section = renderChangelogSection('0.1.1', '2026-01-01', commits);
  assert.ok(section.includes('- typo fix'), 'item sem scope não tem prefixo **scope**:');
});

test('renderChangelogSection: termina com newline', () => {
  const section = renderChangelogSection('0.1.0', '2026-01-01', []);
  assert.ok(section.endsWith('\n'));
});

// ─── prependChangelog ─────────────────────────────────────────────────────────

test('prependChangelog: string vazia → cria header "# Changelog" e insere seção', () => {
  const result = prependChangelog('', '## v0.1.0\nnew section\n');
  assert.ok(result.startsWith('# Changelog\n'), 'deve iniciar com # Changelog');
  assert.ok(result.includes('## v0.1.0\nnew section'));
});

test('prependChangelog: null → cria header "# Changelog" e insere seção', () => {
  const result = prependChangelog(null, '## v0.1.0\ntest\n');
  assert.ok(result.startsWith('# Changelog\n'));
  assert.ok(result.includes('## v0.1.0'));
});

test('prependChangelog: insere após header existente preservando seções antigas', () => {
  const existing = '# Changelog\n\n## v0.0.1\nold section\n';
  const section = '## v0.1.0\nnew section\n';
  const result = prependChangelog(existing, section);
  assert.ok(result.startsWith('# Changelog\n'), 'mantém o header');
  assert.ok(result.includes('## v0.1.0\nnew section'), 'inclui nova seção');
  assert.ok(result.includes('## v0.0.1'), 'preserva seção antiga');
  // Nova seção deve vir antes da antiga
  assert.ok(result.indexOf('## v0.1.0') < result.indexOf('## v0.0.1'), 'nova seção vem antes da antiga');
});

test('prependChangelog: conteúdo sem header recebe a seção no topo', () => {
  const existing = '## v0.0.1\nold stuff\n';
  const section = '## v0.1.0\nnew\n';
  const result = prependChangelog(existing, section);
  assert.ok(result.startsWith('## v0.1.0'), 'seção nova vem no topo quando não há header');
  assert.ok(result.includes('## v0.0.1'), 'seção antiga é preservada');
});

test('prependChangelog: com header existente — BUG: triple newline entre seções', () => {
  // BUG: ao inserir seção num CHANGELOG que já tem header "# Changelog\n\n...",
  // o content é trimmed (remove o \n final), depois o replace insere \n + section + \n
  // após o header. Como o resto do conteúdo começa com \n (da linha em branco original
  // após o header), o resultado fica com 3 newlines consecutivos (\n\n\n) entre a nova
  // seção e o conteúdo antigo, ao invés de 2 (\n\n = 1 linha em branco).
  const existing = '# Changelog\n\n## v0.0.1\nold\n';
  const section = '## v0.1.0\nnew\n';
  const result = prependChangelog(existing, section);

  // BUG: o comportamento ATUAL produz triple newline — o teste falha para documentar o bug
  // O comportamento CORRETO seria ter no máximo \n\n entre seções
  assert.ok(!result.includes('\n\n\n'), 'deve haver no máximo uma linha em branco entre seções');
});

test('prependChangelog: sem linha em branco após header não produz triple newline', () => {
  // Sem blank line após o header no input, o resultado é correto (apenas \n\n)
  const existing = '# Changelog\n## v0.0.1\nold';
  const section = '## v0.1.0\nnew\n';
  const result = prependChangelog(existing, section);
  assert.ok(!result.includes('\n\n\n'), 'sem blank line após header: resultado correto');
});

// ─── extractChangelogSection / extractChangelogRange ─────────────────────────

const CHANGELOG_FIXTURE = [
  '# Changelog',
  '',
  '## v0.12.0 — 2026-03-01',
  '',
  '### Features',
  '',
  '- feature doze',
  '',
  '## v0.11.0 — 2026-02-01',
  '',
  '### Features',
  '',
  '- feature onze',
  '',
  '## v0.10.0 — 2026-01-01',
  '',
  '### Features',
  '',
  '- feature dez',
  '',
].join('\n');

test('extractChangelogSection: extrai a seção do meio', () => {
  const section = extractChangelogSection(CHANGELOG_FIXTURE, '0.11.0');
  assert.ok(section.startsWith('## v0.11.0 — 2026-02-01'));
  assert.ok(section.includes('- feature onze'));
  assert.ok(!section.includes('feature doze'));
  assert.ok(!section.includes('feature dez'));
});

test('extractChangelogSection: versão inexistente → null', () => {
  assert.equal(extractChangelogSection(CHANGELOG_FIXTURE, '9.9.9'), null);
});

test('extractChangelogSection: não casa versão-prefixo (0.9.0 ≠ 0.9.01)', () => {
  const fixture = [
    '## v0.9.01 — 2026-02-02', '', '- patch melhorado', '',
    '## v0.9.0 — 2026-02-01', '', '- nove zero', '',
  ].join('\n');
  const s90 = extractChangelogSection(fixture, '0.9.0');
  assert.ok(s90.startsWith('## v0.9.0 — 2026-02-01'));
  assert.ok(s90.includes('- nove zero'));
  assert.ok(!s90.includes('patch melhorado'));
  const s901 = extractChangelogSection(fixture, '0.9.01');
  assert.ok(s901.startsWith('## v0.9.01 — 2026-02-02'));
  assert.ok(s901.includes('- patch melhorado'));
});

test('extractChangelogRange: entre versões — from exclusive, to inclusive', () => {
  const range = extractChangelogRange(CHANGELOG_FIXTURE, '0.10.0', '0.12.0');
  assert.ok(range.includes('## v0.12.0'));
  assert.ok(range.includes('- feature doze'));
  assert.ok(range.includes('## v0.11.0'));
  assert.ok(range.includes('- feature onze'));
  assert.ok(!range.includes('## v0.10.0'), 'fromVersion é exclusive');
  assert.ok(!range.includes('feature dez'));
});

test('extractChangelogRange: fromVersion inexistente → do início até toVersion (inclusive)', () => {
  const range = extractChangelogRange(CHANGELOG_FIXTURE, '0.1.0', '0.12.0');
  assert.ok(range.startsWith('# Changelog'), 'começa no início do arquivo');
  assert.ok(range.includes('## v0.12.0'));
  assert.ok(range.includes('- feature doze'));
  assert.ok(!range.includes('feature onze'), 'para no fim da seção toVersion');
});

test('extractChangelogRange: toVersion inexistente → null', () => {
  assert.equal(extractChangelogRange(CHANGELOG_FIXTURE, '0.10.0', '9.9.9'), null);
});

test('extractChangelogRange: from == to → null', () => {
  assert.equal(extractChangelogRange(CHANGELOG_FIXTURE, '0.11.0', '0.11.0'), null);
});

test('extractChangelogRange: from antes de to no arquivo → null', () => {
  assert.equal(extractChangelogRange(CHANGELOG_FIXTURE, '0.12.0', '0.10.0'), null);
});

// ─── frontmatterVersion (lib/agent-versioning) ───────────────────────────────

test('frontmatterVersion: chave nova senescal_version', () => {
  const content = '---\nname: x\nsenescal_version: 0.9.0\nagent_revision: 3\n---\n';
  assert.deepEqual(frontmatterVersion(content), { version: '0.9.0', revision: 3 });
});

test('frontmatterVersion: chave legada prismanage_version (agents pré-rename)', () => {
  const content = '---\nname: x\nprismanage_version: 0.8.0\nagent_revision: 2\n---\n';
  assert.deepEqual(frontmatterVersion(content), { version: '0.8.0', revision: 2 });
});

test('frontmatterVersion: chave nova vazia não captura a linha seguinte → fallback p/ legada', () => {
  const content = '---\nsenescal_version:\nprismanage_version: 0.8.0\n---\n';
  assert.deepEqual(frontmatterVersion(content), { version: '0.8.0', revision: 1 });
});

test('frontmatterVersion: ambas as chaves presentes → nova vence', () => {
  const content = '---\nsenescal_version: 0.9.0\nprismanage_version: 0.8.0\n---\n';
  assert.deepEqual(frontmatterVersion(content), { version: '0.9.0', revision: 1 });
});

test('frontmatterVersion: sem agent_revision → revision 1; sem versão → null', () => {
  assert.deepEqual(frontmatterVersion('senescal_version: 0.9.0\n'), { version: '0.9.0', revision: 1 });
  assert.equal(frontmatterVersion('name: x\n'), null);
});
