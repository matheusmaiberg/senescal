/**
 * lib/spec-to-pr.mjs — Gera checklist de docs a partir de uma spec.
 *
 * Recebe o caminho absoluto do diretório da feature e retorna uma string
 * markdown com checklist padronizado para inclusão no body do PR.
 */

import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

function readFrontmatter(filePath) {
  try {
    const content = readFileSync(filePath, 'utf8');
    const m = content.match(/^---\r?\n([\s\S]*?)\r?\n---/);
    if (!m) return {};
    const fm = {};
    for (const line of m[1].split(/\r?\n/)) {
      const kv = line.match(/^(\S[^:]*?)\s*:\s*(.*)$/);
      if (!kv) continue;
      let v = kv[2].trim().replace(/\s+#.*$/, '').trim();
      v = v.replace(/^["']|["']$/g, '');
      fm[kv[1].trim()] = v;
    }
    return fm;
  } catch {
    return {};
  }
}

function fileExists(dir, name) {
  return existsSync(join(dir, name));
}

function hasUncheckedTasks(tasksContent) {
  if (!tasksContent) return false;
  return /^\s*[-*]\s+\[([ ~!])\]/m.test(tasksContent);
}

/**
 * Gera checklist de docs para o body do PR.
 * @param {string} featureDir — caminho absoluto da pasta da feature
 * @returns {string|null}
 */
export function buildSpecChecklist(featureDir) {
  if (!featureDir || !existsSync(featureDir)) return null;

  const statusFm = readFrontmatter(join(featureDir, 'status.md'));
  const tasksContent = fileExists(featureDir, 'tasks.md')
    ? readFileSync(join(featureDir, 'tasks.md'), 'utf8')
    : '';

  const status = statusFm.status?.trim() || '?';
  const checklist = [
    '## Checklist da spec',
    '',
    `- [ ] \`status.md\` reflete o estado desta entrega (atual: \`${status}\`).`,
    `- [ ] \`tasks.md\` foi atualizado (tasks concluídas marcadas).`,
  ];

  if (fileExists(featureDir, 'decisions.md')) {
    checklist.push('- [ ] `decisions.md` registra decisões não-óbvias tomadas neste PR.');
  }
  if (fileExists(featureDir, 'context.md')) {
    checklist.push('- [ ] `context.md` foi atualizado se o PR mudou arquitetura/dependências.');
  }
  if (statusFm.depends_on || statusFm.required_by) {
    checklist.push('- [ ] `depends_on`/`required_by` estão corretos no `status.md`.');
  }

  if (tasksContent && hasUncheckedTasks(tasksContent)) {
    checklist.push('', '> ⚠ Existem tasks não concluídas. Revise antes de mergear.');
  }

  return checklist.join('\n');
}
