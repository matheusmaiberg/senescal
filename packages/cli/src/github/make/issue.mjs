/**
 * github/make/issue.mjs — Cria uma issue GitHub rica via gh issue create
 *
 * Toda execução de processo externo passa por sh() de lib/sh.mjs (sem spawnSync direto).
 *
 * Comando: prismanage github make issue [flags]
 *
 * Flags:
 *   --title <string>       Título da issue (obrigatório)
 *   --body <string>        Corpo raw inline (sobrescreve gerado)
 *   --body-file <path>     Corpo a partir de arquivo (playbook multi-linha); relativo ao cwd
 *   --depends-on <#N,...>  Emite a linha canônica "Depende de: #N" (se o corpo ainda não tiver)
 *   --severity <error|warn|info>  Para mapeamento de label (default: 'warn')
 *   --labels <l1,l2>       Labels explícitas (merged com severity-mapped)
 *   --assignee <user>      Override de default_assignee do config
 *   --milestone <n|texto>  Milestone por número (#N) ou substring do título
 *   --dry-run              Imprime o que seria criado, sem chamar gh
 *   --force                Cria mesmo se já existir issue aberta com título equivalente
 */

import { writeFileSync, unlinkSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

import { requireToken, addItemToProject, moveToStatus } from '../lib/github.mjs';
import { ghCli, sh } from '../lib/sh.mjs';
import { REPO_OWNER, REPO_NAME, STATUS_OPTIONS } from '../lib/config.mjs';
import { listMilestones, resolveMilestone, setIssueMilestone } from '../lib/milestones.mjs';
import { findDuplicateIssues } from '../lib/issue-search.mjs';
import { issuesConfig, issueBody } from '../../lib/issues.mjs';
import { assertNonEmpty } from '../../lib/validation.mjs';

export default {
  name: 'github-make-issue',
  description: 'Cria uma issue GitHub rica a partir de flags ou resultado de check plugin',
  when: ['manual'],
  supports_dry_run: true,
  usage: [
    'prismanage github make issue --title "Bug: X" [--severity error|warn|info]',
    'prismanage github make issue --title "..." --body-file ./playbook.md --milestone <n|titulo>',
    'prismanage github make issue --title "..." --body-file ./pb.md --depends-on "#12,#13"',
    'prismanage github make issue --title "..." --labels l1,l2 --assignee user --dry-run',
  ],

  async run(ctx) {
    const { paths, args, log } = ctx;
    const flags = args.flags ?? {};
    const { dryRun } = args;

    // ─── Título ────────────────────────────────────────────────────────────────
    const rawTitle = flags.title;
    const titleCheck = assertNonEmpty(rawTitle, 'title');
    if (!titleCheck.ok) {
      return {
        ok: false,
        message: titleCheck.message,
        fix_hint: 'Uso: prismanage github make issue --title "Título da issue"',
      };
    }

    // ─── Config ────────────────────────────────────────────────────────────────
    const iCfg = issuesConfig(ctx);
    // Repo canônico via github/lib/config.mjs (fail-loud: lança mensagem clara
    // se repo.owner/name faltar em manage.config.json — não há fallback mágico).
    const repo = { owner: REPO_OWNER, name: REPO_NAME };

    // ─── Severidade + labels ───────────────────────────────────────────────────
    const severity = flags.severity ?? 'warn';
    const severityLabel = iCfg.labels[severity] ?? '';

    const extraLabels = flags.labels
      ? String(flags.labels).split(',').map((l) => l.trim()).filter(Boolean)
      : [];

    const allLabels = [severityLabel, ...extraLabels].filter(Boolean);

    // ─── Assignee ──────────────────────────────────────────────────────────────
    const assignee = flags.assignee ?? iCfg.default_assignee ?? '';

    // ─── Milestone (opcional) ──────────────────────────────────────────────────
    // Resolvido ANTES da criação: milestone inválido falha rápido, sem criar
    // issue órfã. Aceita número ("2", "#2") ou substring do título.
    let milestone = null;
    if (flags.milestone != null && flags.milestone !== true) {
      const mRef = String(flags.milestone).trim().replace(/^#/, '');
      try {
        if (/^\d+$/.test(mRef)) {
          milestone = listMilestones({ state: 'all' }).find((m) => m.number === Number(mRef)) ?? null;
          if (!milestone) throw new Error(`Milestone #${mRef} não existe no repositório`);
        } else {
          milestone = resolveMilestone(mRef);
        }
      } catch (err) {
        return {
          ok: false,
          message: err.message,
          fix_hint: 'Liste os milestones: prismanage github check milestones',
        };
      }
    }

    // ─── Título final ──────────────────────────────────────────────────────────
    const prefix = iCfg.title_prefix ?? '';
    const title = prefix ? `${prefix}${rawTitle}` : rawTitle;

    // ─── Corpo ─────────────────────────────────────────────────────────────────
    // Precedência: --body (inline) > --body-file (arquivo) > gerado pela severidade.
    let body;
    if (flags.body) {
      body = String(flags.body);
    } else if (flags['body-file'] !== undefined) {
      if (flags['body-file'] === true) {
        return {
          ok: false,
          message: '--body-file exige um caminho de arquivo',
          fix_hint: 'Ex.: --body-file ./playbook.md',
        };
      }
      const bodyFilePath = resolve(process.cwd(), String(flags['body-file']));
      try {
        body = readFileSync(bodyFilePath, 'utf-8');
      } catch (err) {
        return {
          ok: false,
          message: `Não consegui ler --body-file "${flags['body-file']}": ${err.message}`,
          fix_hint: 'Confira o caminho do arquivo (relativo ao diretório atual).',
        };
      }
    } else {
      body = issueBody(
        {
          message: rawTitle,
          severity,
          fix_hint: null,
          details: [],
          open_questions: [],
        },
        { plugin: null, repo },
      );
    }

    // ─── Dependências (--depends-on "#12,#13") ──────────────────────────────────
    // Emite a linha canônica "Depende de: #N" que `sync deps`/`check queue` leem.
    // Só injeta se o corpo ainda não declarar dependência (evita duplicar).
    if (flags['depends-on'] != null && flags['depends-on'] !== true) {
      const refs = String(flags['depends-on']).match(/\d+/g) ?? [];
      if (refs.length && !/^>?\s*Depende de:/im.test(body)) {
        body = `${body.trimEnd()}\n\nDepende de: ${refs.map((n) => `#${n}`).join(', ')}\n`;
      }
    }

    const bodyCheck = assertNonEmpty(body, 'body');
    if (!bodyCheck.ok) {
      return {
        ok: false,
        message: bodyCheck.message,
        fix_hint: 'Forneça --body ou use --severity para gerar body padrão',
      };
    }

    // ─── Auth ──────────────────────────────────────────────────────────────────
    const auth = requireToken();
    if (!auth.ok) {
      return { ok: false, message: auth.error, fix_hint: 'Verifique auth: gh auth status' };
    }

    // ─── Guard de dedup ────────────────────────────────────────────────────────
    // Falha make-issue-sem-dedup: antes de criar, checa se já há issue ABERTA com
    // título equivalente (match exato normalizado). --force ignora o guard.
    // Fail-open: se a PRÓPRIA busca falhar, NÃO bloqueia a criação (guard é
    // assistivo, não gate duro) — só avisa no log.
    if (!flags.force) {
      let dups = [];
      try {
        dups = findDuplicateIssues(title, { state: 'open' });
      } catch (err) {
        log?.warn?.(`dedup: busca falhou, prosseguindo sem guard — ${err.message}`);
      }
      if (dups.length > 0) {
        return {
          ok: false,
          message: `Issue aberta com título equivalente já existe: ${dups.map((d) => `#${d.number}`).join(', ')}`,
          fix_hint: 'Revise o título ou use --force para criar mesmo assim.',
          details: dups.map((d) => `#${d.number} ${d.title} — ${d.url}`),
        };
      }
    }

    // ─── Montar args do gh ─────────────────────────────────────────────────────
    const labelArgs = allLabels.flatMap((l) => ['--label', l]);
    const assigneeArgs = assignee ? ['--assignee', assignee] : [];

    // ─── Dry-run ───────────────────────────────────────────────────────────────
    if (dryRun) {
      const ghPreview = [
        'gh issue create',
        `--title "${title}"`,
        '--body-file <tmp>',
        ...labelArgs,
        ...assigneeArgs,
        ...(milestone ? [`+ milestone #${milestone.number} "${milestone.title}"`] : []),
      ].join(' ');

      const bodyPreview = body.split('\n').slice(0, 3).join(' | ');

      return {
        ok: true,
        result: 'dry-run',
        message: `dry-run: ${ghPreview}`,
        details: [title, bodyPreview],
      };
    }

    // ─── Escrever corpo em arquivo temporário ──────────────────────────────────
    const tmpPath = join(tmpdir(), `prismanage-issue-${Date.now()}-${Math.random().toString(36).slice(2)}.md`);
    let tmpWritten = false;

    try {
      writeFileSync(tmpPath, body, 'utf-8');
      tmpWritten = true;

      const repoRoot = paths.root;

      let url;
      try {
        url = sh(
          'gh',
          [
            'issue', 'create',
            '--title', title,
            '--body-file', tmpPath,
            ...labelArgs,
            ...assigneeArgs,
          ],
          { cwd: repoRoot },
        );
      } catch (err) {
        return {
          ok: false,
          message: `Falha ao criar issue: ${err.message}`,
          fix_hint: 'Verifique auth: gh auth status',
        };
      }

      const number = parseInt(url.split('/').pop(), 10);

      // Milestone via PATCH REST (gh issue create --milestone exige título exato;
      // o PATCH por número é determinístico).
      let milestoneNote = null;
      if (milestone) {
        try {
          setIssueMilestone(number, milestone.number);
          milestoneNote = `Milestone: #${milestone.number} "${milestone.title}"`;
        } catch (err) {
          milestoneNote = `AVISO: issue criada, mas falhou ao setar milestone: ${err.message}`;
        }
      }

      // ─── Board: best-effort add + move to Todo ────────────────────────────
      const details = milestoneNote ? [milestoneNote] : [];
      let boardNote;
      try {
        const nodeId = JSON.parse(
          ghCli(['issue', 'view', String(number), '--json', 'id'], { cwd: paths.root }),
        ).id;
        const addResult = await addItemToProject(nodeId);
        const itemId = addResult.data?.itemId ?? null;
        if (itemId && STATUS_OPTIONS.todo) {
          await moveToStatus(itemId, STATUS_OPTIONS.todo);
        }
        boardNote = 'Board: adicionada em Todo';
      } catch (err) {
        boardNote = `Board: aviso — ${err.message}`;
      }
      details.push(boardNote);

      return {
        ok: true,
        number,
        url,
        message: `Issue #${number} criada: ${url}`,
        details,
      };
    } finally {
      if (tmpWritten) {
        try { unlinkSync(tmpPath); } catch { /* ignorar falha de cleanup */ }
      }
    }
  },
};
