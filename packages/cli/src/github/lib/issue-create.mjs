/**
 * github/lib/issue-create.mjs — Criação de issue GitHub via `gh issue create` (primitivo).
 *
 * Único ponto que chama `gh issue create` no domínio github/ — `github/make/issue.mjs`
 * (comando CLI completo, com milestone/dedup/board) e `tools/make/flaw.mjs`
 * (`--open-issue`, sem milestone/board) consomem esta função.
 */
import { writeFileSync, unlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { sh as defaultSh } from './sh.mjs';

/**
 * Cria uma issue GitHub simples (title + body + labels + assignee) via `gh issue create`.
 * Não faz milestone, dedup, nem board — primitivo reusável.
 *
 * @param {{ title: string, body: string, labels?: string[], assignee?: string|null, cwd: string, _sh?: Function }} opts
 *   `_sh` é seam de teste — injeta um stub no lugar de `sh()`. Produção nunca o usa.
 * @returns {{ number: number, url: string }}
 * @throws {Error} se `gh issue create` falhar
 */
export function createSimpleIssue({ title, body, labels = [], assignee = null, cwd, _sh = defaultSh }) {
  const tmpPath = join(tmpdir(), `prismanage-issue-${Date.now()}-${Math.random().toString(36).slice(2)}.md`);
  try {
    writeFileSync(tmpPath, body, 'utf-8');
    const labelArgs = labels.flatMap((l) => ['--label', l]);
    const assigneeArgs = assignee ? ['--assignee', assignee] : [];
    const url = _sh(
      'gh',
      ['issue', 'create', '--title', title, '--body-file', tmpPath, ...labelArgs, ...assigneeArgs],
      { cwd },
    );
    const number = parseInt(url.split('/').pop(), 10);
    return { number, url: url.trim() };
  } finally {
    try { unlinkSync(tmpPath); } catch { /* ignorar falha de cleanup */ }
  }
}
