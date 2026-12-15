/**
 * github/lib/issue-create.mjs — Criação de issue GitHub via `gh issue create` (primitivo).
 *
 * Único ponto que chama `gh issue create` no domínio github/ — `github/make/issue.mjs`
 * (comando CLI completo, com milestone/dedup/board) e `tools/make/flaw.mjs`
 * (`--open-issue`, sem milestone/board) consomem esta função.
 *
 * Escrita resiliente: 5xx/corpo vazio do GitHub é retentado com backoff curto e,
 * antes de cada nova tentativa, procura uma issue recém-criada com o MESMO título
 * (não duplica). Falha final vira erro claro (GhApiError) com fix_hint.
 */
import { writeFileSync, unlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { sh as defaultSh, isTransientError } from './sh.mjs';
import { withRecovery, retryConfig, toExpectedError } from './gh-write.mjs';

/**
 * Cria uma issue GitHub simples (title + body + labels + assignee) via `gh issue create`.
 * Não faz milestone, dedup por título aberto, nem board — primitivo reusável.
 *
 * @param {{ title: string, body: string, labels?: string[], assignee?: string|null, milestone?: string|null, cwd: string, _sh?: Function,
 *           _sleep?: (ms:number)=>void, _cfg?: {retries:number,baseMs:number}, _notify?: (l:string)=>void }} opts
 *   `_sh`/`_sleep`/`_cfg` são seams de teste. Produção nunca os usa.
 * @returns {{ number: number, url: string }}
 * @throws {Error} se `gh issue create` falhar
 */
export function createSimpleIssue({ title, body, labels = [], assignee = null, milestone = null, cwd, _sh = defaultSh, _sleep, _cfg, _notify }) {
  const tmpPath = join(tmpdir(), `senescal-issue-${Date.now()}-${Math.random().toString(36).slice(2)}.md`);
  const cfg = _cfg ?? retryConfig();
  const startedAt = Date.now();
  try {
    writeFileSync(tmpPath, body, 'utf-8');
    const labelArgs = labels.flatMap((l) => ['--label', l]);
    const assigneeArgs = assignee ? ['--assignee', assignee] : [];
    const milestoneArgs = milestone ? ['--milestone', milestone] : [];

    const run = () => _sh(
      'gh',
      ['issue', 'create', '--title', title, '--body-file', tmpPath, ...labelArgs, ...assigneeArgs, ...milestoneArgs],
      { cwd, maxAttempts: 1 },
    );
    // A tentativa "falha" pode ter criado a issue: procura a recém-criada (mesmo título).
    const verify = () => {
      const raw = _sh('gh', ['issue', 'list', '--state', 'open', '--author', '@me', '--limit', '10', '--json', 'url,title,createdAt'], { cwd, maxAttempts: 1 });
      const hit = JSON.parse(raw).find((i) => i.title === title && Date.parse(i.createdAt) >= startedAt - 120_000);
      return hit ? { value: hit.url } : null;
    };

    let url;
    try {
      url = withRecovery({ run, verify, isTransient: isTransientError, cfg, sleep: _sleep, notify: _notify, label: 'gh issue create' });
    } catch (err) {
      throw isTransientError(err) ? toExpectedError('gh issue create', err, cfg) : err;
    }
    const number = parseInt(url.split('/').pop(), 10);
    return { number, url: url.trim() };
  } finally {
    try { unlinkSync(tmpPath); } catch { /* ignorar falha de cleanup */ }
  }
}
