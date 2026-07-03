/**
 * release/lib/conventional.mjs — Conventional commits → semver + changelog (PURO)
 *
 * Funções determinísticas sem rede/filesystem: recebem linhas de `git log`
 * e devolvem bump, versão e seção de changelog. Testáveis sem mock.
 */

/** Parseia uma linha "<hash> <subject>" de git log --format="%h %s". */
export function parseCommitLine(line) {
  const m = /^([0-9a-f]{7,40})\s+(.*)$/.exec(String(line).trim());
  if (!m) return null;
  const [, hash, subject] = m;
  const cc = /^(\w+)(\([^)]*\))?(!)?:\s*(.+)$/.exec(subject);
  if (!cc) return { hash, type: null, scope: null, breaking: false, subject };
  const [, type, scope, bang, description] = cc;
  return {
    hash,
    type: type.toLowerCase(),
    scope: scope ? scope.slice(1, -1) : null,
    breaking: bang === '!',
    subject: description,
  };
}

/** Parseia o output completo de git log (uma linha por commit). */
export function parseCommits(logOutput) {
  return String(logOutput ?? '')
    .split(/\r?\n/)
    .map(parseCommitLine)
    .filter(Boolean);
}

/**
 * Bump semântico determinístico a partir dos commits:
 * BREAKING (`!` ou BREAKING CHANGE no body*) → major · feat → minor · resto → patch.
 * (*bodies chegam via flag `breaking` já resolvida pelo caller)
 * @returns {'major'|'minor'|'patch'|null} null = nada releasável (sem commits)
 */
export function computeBump(commits) {
  if (!commits.length) return null;
  if (commits.some((c) => c.breaking)) return 'major';
  if (commits.some((c) => c.type === 'feat')) return 'minor';
  return 'patch';
}

/** Incrementa versão semver "X.Y.Z" pelo bump. Versões 0.x: major vira minor (convenção 0.x instável). */
export function nextVersion(current, bump) {
  const m = /^(\d+)\.(\d+)\.(\d+)(?:-.*)?$/.exec(String(current).trim());
  if (!m) throw new Error(`Versão atual não é semver: "${current}"`);
  let [major, minor, patch] = m.slice(1).map(Number);
  const effective = major === 0 && bump === 'major' ? 'minor' : bump;
  if (effective === 'major') { major++; minor = 0; patch = 0; }
  else if (effective === 'minor') { minor++; patch = 0; }
  else { patch++; }
  return `${major}.${minor}.${patch}`;
}

/**
 * Versão de pre-release: `<próxima>-rc.N`.
 * Se a atual já é rc da mesma base, incrementa N; senão rc.0 da próxima versão.
 */
export function nextPrereleaseVersion(current, bump) {
  const rc = /^(\d+\.\d+\.\d+)-rc\.(\d+)$/.exec(String(current).trim());
  if (rc) return `${rc[1]}-rc.${Number(rc[2]) + 1}`;
  return `${nextVersion(current, bump)}-rc.0`;
}

const SECTION_ORDER = [
  ['breaking', '⚠ BREAKING'],
  ['feat', 'Features'],
  ['fix', 'Fixes'],
  ['perf', 'Performance'],
  ['refactor', 'Refactors'],
  ['docs', 'Docs'],
  ['chore', 'Chores'],
  ['other', 'Outros'],
];

/**
 * Renderiza a seção de changelog de uma versão (markdown determinístico).
 * @param {string} version — ex.: "0.1.0" ou "0.1.0-rc.0"
 * @param {string} dateIso — "YYYY-MM-DD" (injetada — função continua pura)
 * @param {Array} commits — de parseCommits
 */
export function renderChangelogSection(version, dateIso, commits) {
  const buckets = new Map(SECTION_ORDER.map(([k]) => [k, []]));
  for (const c of commits) {
    const key = c.breaking ? 'breaking' : buckets.has(c.type) ? c.type : 'other';
    buckets.get(key).push(c);
  }

  const lines = [`## v${version} — ${dateIso}`];
  for (const [key, title] of SECTION_ORDER) {
    const items = buckets.get(key);
    if (!items.length) continue;
    lines.push('', `### ${title}`, '');
    for (const c of items) {
      lines.push(`- ${c.scope ? `**${c.scope}**: ` : ''}${c.subject} (${c.hash.slice(0, 7)})`);
    }
  }
  return lines.join('\n') + '\n';
}

/** Prepend de seção num CHANGELOG.md existente (mantém o header "# Changelog"). */
export function prependChangelog(existing, section) {
  const content = String(existing ?? '').trim();
  if (!content) return `# Changelog\n\n${section}`;
  const headerMatch = /^(# [^\n]+)\n?/.exec(content);
  if (headerMatch) {
    // Remove o header + espaço em branco seguinte; remonta com exatamente
    // uma linha em branco entre header, seção nova e conteúdo antigo.
    const rest = content.slice(headerMatch[0].length).replace(/^\s*\n/, '');
    return `${headerMatch[1]}\n\n${section.trimEnd()}\n${rest ? `\n${rest}` : ''}${rest ? '\n' : ''}`;
  }
  return `${section.trimEnd()}\n\n${content}\n`;
}
