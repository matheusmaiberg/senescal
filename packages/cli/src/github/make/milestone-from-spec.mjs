/**
 * github/make/milestone-from-spec.mjs — Gera o milestone (título + descrição) de uma fase
 * a partir da spec em docs/ — parsing 100% determinístico, zero IA.
 *
 * specs-as-milestones: a descrição do milestone vira o contrato executável da
 * fase (objetivo + EARS + DoD), permitindo eliminar tasks/status/context.md.
 *
 * Comando: prismanage github make milestone-from-spec <feature> --fase <N> [--create | --update <n>] [--dry-run]
 *
 * Fontes parseadas:
 *   docs/especificacoes/<feature>/tasks.md  → título da fase (## FASE N — …) e refs EARS dos TGs
 *   docs/especificacoes/<feature>/ears.md   → texto de cada requisito (**ID** — …)
 *   docs/especificacoes/<feature>/prd.md    → objetivo (primeiro parágrafo)
 */

import { readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';

import { expandEarsRanges, listMilestoneIssues, parseDependsOn } from '../lib/github.mjs';
import { requireAuth, fail, succeed } from '../lib/plugin-kit.mjs';
import { createMilestone } from '../lib/milestones.mjs';
import { ghCli } from '../lib/sh.mjs';
import { repoPath } from '../lib/config.mjs';
import { resolveFeatureDir } from '#lib/specs';

// ─── parsing puro ────────────────────────────────────────────────────────────

/** Seção "## FASE <N> — <título>[ · EARS: ...]" do tasks.md até o próximo "## ". */
export function parseFaseSection(tasksContent, faseNumber) {
  const re = new RegExp(`^##\\s+FASE\\s+${faseNumber}\\s+—\\s+(.+)$`, 'im');
  const m = re.exec(tasksContent);
  if (!m) return null;
  const title = m[1]
    .split('·')[0]                       // corta anotações "· EARS: ..." do heading
    .replace(/\s*\([^)]*\)\s*$/, '')     // remove "(em andamento)" etc.
    .trim();
  const start = m.index + m[0].length;
  const next = tasksContent.slice(start).search(/^##\s+/m);
  const body = next === -1 ? tasksContent.slice(start) : tasksContent.slice(start, start + next);
  // EARS podem estar anotados no próprio heading ("· EARS: X..Y") — inclui a linha.
  return { title, body: `${m[1]}\n${body}` };
}

/** Mapa ID → texto do ears.md (linhas "**PMS-001** — texto"). */
export function parseEarsMap(earsContent) {
  const map = new Map();
  const re = /^\*\*([A-Z]{2,6}-\d{3})\*\*\s+—\s+(.+)$/gm;
  let m;
  while ((m = re.exec(earsContent)) !== null) map.set(m[1], m[2].trim());
  return map;
}

/** Primeiro parágrafo do prd.md (pós-frontmatter, pós-headings). */
export function parsePrdObjective(prdContent) {
  let text = prdContent.replace(/^---[\s\S]*?---\s*/m, '');
  const lines = text.split(/\r?\n/);
  const para = [];
  for (const line of lines) {
    const t = line.trim();
    if (!t) { if (para.length) break; continue; }
    if (t.startsWith('#') || t.startsWith('>')) { if (para.length) break; continue; }
    para.push(t);
  }
  return para.join(' ').slice(0, 500);
}

function buildDescription({ feature, fase, faseTitle, objective, earsIds, earsMap, issues }) {
  const lines = [
    `Fase ${fase} da spec \`${feature}\` — ${faseTitle}.`,
    '',
    '## Objetivo',
    objective || `Ver \`docs/especificacoes/${feature}/prd.md\`.`,
    '',
    '## Requisitos EARS cobertos',
    ...earsIds.map((id) => `- **${id}** — ${earsMap.get(id) ?? '(texto não encontrado no ears.md)'}`),
    '',
  ];

  if (issues?.length) {
    lines.push('## Sub-issues (ordem de execução)', '| # | Entrega | Depende de |', '|---|---|---|');
    for (const i of issues) {
      const deps = parseDependsOn(i.body);
      lines.push(`| #${i.number} | ${i.title.replace(/\|/g, '·')} | ${deps.length ? deps.map((d) => `#${d}`).join(', ') : '—'} |`);
    }
    lines.push('');
  } else {
    lines.push('## Sub-issues', `(criar com: \`prismanage github make issue --milestone <n>\` + \`sync subtasks\`)`, '');
  }

  lines.push(
    '## Definition of Done',
    '- Todas as sub-issues mergeadas (gates verdes: `prismanage github check gates <n>`)',
    '- `prismanage github check ears --milestone <n>` ✓ (todo requisito coberto)',
    '- `decisions.md` da spec atualizado',
  );
  return lines.join('\n');
}

// ─── plugin ──────────────────────────────────────────────────────────────────

export default {
  name: 'github-make-milestone-from-spec',
  description: 'Gera título/descrição do milestone de uma fase a partir da spec (parsing determinístico)',
  when: ['manual'],
  supports_dry_run: true,
  usage: [
    'prismanage github make milestone-from-spec pms-ota --fase 2 --create',
    'prismanage github make milestone-from-spec pms-ota --fase 1 --update 2   # regenera a descrição do milestone #2',
    'prismanage github make milestone-from-spec pms-ota --fase 1 --dry-run',
  ],

  async run(ctx) {
    const { log, args } = ctx;
    const feature = args.positional[0];
    const fase = args.flags.fase;
    const updateNumber = args.flags.update != null && args.flags.update !== true ? Number(args.flags.update) : null;
    const create = args.flags.create === true;

    if (!feature || fase == null || fase === true) {
      return fail(
        'Uso: prismanage github make milestone-from-spec <feature> --fase <N> [--create | --update <n>]',
        'Ex.: prismanage github make milestone-from-spec pms-ota --fase 2 --create',
      );
    }

    const auth = requireAuth();
    if (auth.fail) return auth.fail;

    const specDir = resolveFeatureDir(ctx, { featureName: feature });
    if (!specDir) {
      return fail(`Spec não encontrada: "${feature}"`, `Crie com: prismanage docs make spec ${feature}`);
    }
    const tasksPath = join(specDir, 'tasks.md');
    const earsPath = join(specDir, 'ears.md');
    const prdPath = join(specDir, 'prd.md');

    if (!existsSync(tasksPath)) {
      return fail(`Spec "${feature}" não tem tasks.md`, `Verifique ${specDir}`);
    }

    const section = parseFaseSection(readFileSync(tasksPath, 'utf-8'), Number(fase));
    if (!section) {
      return fail(`tasks.md de "${feature}" não tem "## FASE ${fase} — …"`, 'Confira o número da fase');
    }

    const earsMap = existsSync(earsPath) ? parseEarsMap(readFileSync(earsPath, 'utf-8')) : new Map();
    const earsIds = expandEarsRanges(section.body).filter((id) => earsMap.size === 0 || earsMap.has(id));
    const objective = existsSync(prdPath) ? parsePrdObjective(readFileSync(prdPath, 'utf-8')) : '';

    const title = `${feature}/f${fase} — ${section.title}`;
    const issues = updateNumber ? listMilestoneIssues(updateNumber, { state: 'all' }).filter((i) => !i.isUmbrella) : null;
    const description = buildDescription({ feature, fase, faseTitle: section.title, objective, earsIds, earsMap, issues });

    if (args.dryRun || (!create && !updateNumber)) {
      return succeed(`[dry-run] Milestone gerado da spec (${earsIds.length} EARS)`, {
        result: 'dry-run',
        title,
        details: [title, '', ...description.split('\n')],
        next_command: `prismanage github make milestone-from-spec ${feature} --fase ${fase} ${updateNumber ? `--update ${updateNumber}` : '--create'}`,
      });
    }

    if (updateNumber) {
      log.info(`Atualizando milestone #${updateNumber}…`);
      ghCli([
        'api', repoPath('milestones', updateNumber),
        '-X', 'PATCH', '-f', `title=${title}`, '-f', `description=${description}`,
      ]);
      return succeed(`Milestone #${updateNumber} atualizado: "${title}" (${earsIds.length} EARS)`, {
        milestone_number: updateNumber,
        next_command: `prismanage github check ears --milestone ${updateNumber}`,
      });
    }

    log.info(`Criando milestone "${title}"…`);
    const created = createMilestone({ title, description });
    return succeed(`Milestone #${created.number} criado: "${title}" (${earsIds.length} EARS)`, {
      milestone_number: created.number,
      next_command: `prismanage github make issue --milestone ${created.number} --title "..." (issues-playbook da fase)`,
    });
  },
};
