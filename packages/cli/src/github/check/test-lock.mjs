/**
 * github/check/test-lock.mjs — Confirma que os arquivos de teste travados pelo
 * test-author (marcador `test-lock: <sha>` no diário) não foram editados depois.
 *
 * Comando: prismanage github check test-lock <#issue>
 */
import { sh } from '../lib/sh.mjs';
import { listIssueComments, hasJournalMarker } from '../lib/github.mjs';
import { requireAuth, requireIssueArg, fail, succeed } from '../lib/plugin-kit.mjs';

// Regex de arquivo de teste — cobre test/*.test.mjs e __tests__/**, qualquer extensão JS/TS.
export const TEST_FILE_RE = /\.test\.(mjs|cjs|js|jsx|ts|tsx)$|(^|\/)__tests__\//;

/** Extrai o ÚLTIMO marcador `test-lock: <sha>` do body do diário (ordem = ordem de append). Puro. */
export function extractLatestTestLockSha(journalBody) {
  const re = /test-lock:\s*([0-9a-f]{7,40})/g;
  let match, last = null;
  while ((match = re.exec(journalBody)) !== null) last = match[1];
  return last;
}

/** Dado um diff --name-only (string), retorna os arquivos de teste tocados. Puro. */
export function testFilesTouched(diffNames) {
  return diffNames.split(/\r?\n/).filter(Boolean).filter((f) => TEST_FILE_RE.test(f));
}

export default {
  name: 'github-check-test-lock',
  description: 'Confirma que os arquivos de teste travados pelo test-author não foram editados depois (contrato TDD)',
  severity: 'error',
  when: ['manual'],
  supports_dry_run: false,
  usage: ['prismanage github check test-lock 15'],

  async run(ctx) {
    const { paths, args } = ctx;
    const auth = requireAuth();
    if (auth.fail) return auth.fail;
    const res = requireIssueArg(args, 'check test-lock');
    if (res.fail) return res.fail;
    const { issue } = res;

    const comments = listIssueComments(issue.number);
    const journalComment = comments.find((c) => hasJournalMarker(c.body));
    const sha = journalComment ? extractLatestTestLockSha(journalComment.body) : null;

    if (!sha) {
      return succeed(`Issue #${issue.number}: sem marcador test-lock (issue sem TDD) — no-op`, {
        locked: false,
      });
    }

    let diffNames;
    try {
      diffNames = sh('git', ['diff', `${sha}..HEAD`, '--name-only'], { cwd: paths.root });
    } catch (err) {
      return fail(
        `Issue #${issue.number}: commit do test-lock (${sha.slice(0, 7)}) não foi encontrado no histórico atual`,
        'Confirme se o commit não sumiu por rebase/force-push; se sumiu, peça ao test-author para registrar um NOVO test-lock.',
        { lock_sha: sha, error: err.message },
      );
    }
    const touched = testFilesTouched(diffNames);

    if (touched.length > 0) {
      return fail(
        `Issue #${issue.number}: implementor editou arquivo(s) de teste travado(s) após ${sha.slice(0, 7)}: ${touched.join(', ')}`,
        'Reverta a edição do teste ou peça ao test-author para registrar um NOVO test-lock (nova rodada de sync journal) se o teste precisava mudar de verdade.',
        { touched, lock_sha: sha },
      );
    }

    return succeed(`Issue #${issue.number}: contrato de teste íntegro desde ${sha.slice(0, 7)}`, {
      locked: true,
      lock_sha: sha,
    });
  },
};
