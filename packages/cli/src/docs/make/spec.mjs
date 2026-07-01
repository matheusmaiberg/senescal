/**
 * docs/make/spec.mjs — Scaffolda o núcleo de uma spec de feature.
 *
 * A IA PREENCHE, não cria a estrutura: os templates são do SISTEMA
 * (prismanage/templates/specs/), versionados com o CLI. Este plugin estampa o
 * núcleo em docs/especificacoes/<feature>/ e a partir daí o agente só preenche.
 *
 * Uso:
 *   prismanage docs make spec <feature> [flags]
 *
 * Flags:
 *   --title "<...>"   título-base (default: Title-Case do <feature>)
 *   --owner "<...>"   decisor de produto/negócio (default: "")
 *   --branch "<...>"  branch de trabalho (default: branch atual do git)
 *   --prefix "<...>"  prefixo EARS, ex.: BE | PAY (default: "")
 *   --with-runbook    também cria runbook.md (default: OFF — runbook é opcional)
 *   --overwrite       sobrescreve arquivos existentes (default: OFF — idempotente)
 *   --dry-run         só lista o que seria criado
 *
 * Escopo: SÓ escreve arquivos (sem git/issue/PR/board) — pura/local/idempotente.
 *
 * when: ['manual']
 */

import nodePath from 'node:path';

import { readText, writeText, exists } from '#lib/fs';
import { git } from '#lib/git';
import { specsConfig } from '#lib/specs';

function slugToTitle(slug) {
  return slug.split('-').map((w) => w.charAt(0).toUpperCase() + w.slice(1)).join(' ');
}

function applyTemplate(template, vars) {
  // Substituição com FUNÇÃO de replacement: o valor é inserido LITERALMENTE — sem o
  // parser de `$&`/`$1`/`$\`` do String.replace corromper valores que contenham `$`
  // (ex.: --owner "R$ 5 & cia").
  return template.replace(
    /\{(feature|title|updated|created|owner|branch|prefix)\}/g,
    (_, k) => vars[k] ?? '',
  );
}

function currentBranch(root) {
  const res = git(['rev-parse', '--abbrev-ref', 'HEAD'], { cwd: root, allowFail: true });
  const b = res.ok ? res.stdout.trim() : '';
  return b && b !== 'HEAD' ? b : '';
}

export default {
  name: 'docs-make-spec',
  description: 'Scaffolda o núcleo de uma spec em docs/especificacoes/<feature>/ a partir de prismanage/templates/specs/',
  when: ['manual'],
  supports_dry_run: true,

  async run(ctx) {
    const { log, paths, args } = ctx;
    const cfg = specsConfig(ctx);
    const CORE = cfg.required_files.map((f) => f.replace('.md', ''));
    const OPTIONAL = cfg.optional_files.map((f) => f.replace('.md', ''));

    let feature = (args.flags.feature ?? args.positional?.[0] ?? '').trim();
    const dryRun = args.dryRun ?? false;
    // Flags booleanos vindos ANTES do positional engolem a <feature> (limitação do
    // parser: `--with-runbook minha-feat` vira {'with-runbook':'minha-feat'}).
    // Normaliza p/ boolean e recupera a feature engolida.
    let overwrite = args.flags.overwrite === true;
    let withRunbook = args.flags['with-runbook'] === true;
    for (const k of ['with-runbook', 'overwrite']) {
      const v = args.flags[k];
      if (typeof v === 'string') {
        if (!feature) feature = v.trim();
        if (k === 'with-runbook') withRunbook = true;
        else overwrite = true;
      }
    }

    // ── validação ──────────────────────────────────────────────────────────────
    if (!feature) {
      return {
        ok: false,
        message: 'Argumento obrigatório: <feature>',
        fix_hint: 'prismanage docs make spec beds24 --owner "dono" --prefix BE',
      };
    }
    if (!/^[a-z0-9-]+$/.test(feature)) {
      return {
        ok: false,
        message: `feature deve ser kebab-case: "${feature}"`,
        fix_hint: 'Ex.: beds24, payments-production, ical-sync',
      };
    }

    // ── resolver templates do sistema ────────────────────────────────────────────
    const templatesDir = nodePath.join(paths.scripts, 'templates', 'specs');
    if (!(await exists(templatesDir))) {
      return {
        ok: false,
        message: 'Templates do sistema não encontrados',
        fix_hint: `Esperado: ${nodePath.relative(paths.root, templatesDir).replace(/\\/g, '/')}/`,
      };
    }

    // specsRoot vem do bloco `specs` do config (mesma FONTE ÚNICA do docs check prds,
    // que usa join(paths.root, cfg.root)) — não hardcodar 'especificacoes'.
    const specsRoot = cfg.root;
    const outDir = nodePath.join(paths.root, specsRoot, feature);
    const relOut = nodePath.relative(paths.root, outDir).replace(/\\/g, '/');

    const vars = {
      feature,
      title: (args.flags.title ?? slugToTitle(feature)).toString(),
      owner: (args.flags.owner ?? '').toString(),
      branch: (args.flags.branch ?? currentBranch(paths.root)).toString(),
      prefix: (args.flags.prefix ?? '').toString(),
      updated: new Date().toISOString().slice(0, 10),
      created: new Date().toISOString().slice(0, 10),
    };

    const files = [...CORE, ...(withRunbook ? OPTIONAL : [])];

    // ── estampar ─────────────────────────────────────────────────────────────────
    const created = [];
    const skipped = [];

    for (const artifact of files) {
      const templatePath = nodePath.join(templatesDir, `${artifact}.md`);
      const outPath = nodePath.join(outDir, `${artifact}.md`);
      const rel = `${relOut}/${artifact}.md`;

      if ((await exists(outPath)) && !overwrite) {
        log.warn(`já existe, pulando: ${rel}`);
        skipped.push(rel);
        continue;
      }

      let templateContent;
      try {
        templateContent = await readText(templatePath);
      } catch {
        return {
          ok: false,
          message: `Template do sistema ausente: templates/specs/${artifact}.md`,
          fix_hint: 'Verifique prismanage/templates/specs/ — o núcleo deve ter os 7 arquivos',
        };
      }

      const content = applyTemplate(templateContent, vars);

      if (dryRun) {
        log.info(`[dry-run] criaria: ${rel}`);
        created.push(`[dry-run] ${rel}`);
        continue;
      }

      await writeText(outPath, content);
      log.success(`criado: ${rel}`);
      created.push(rel);
    }

    const result = dryRun ? 'dry-run' : created.length ? 'created' : 'exists';
    const ok = true;

    return {
      ok,
      result,
      path: relOut,
      message: dryRun
        ? `[dry-run] ${created.length} arquivo(s) seriam criados em ${relOut}/`
        : created.length
          ? `${created.length} arquivo(s) criado(s) em ${relOut}/${skipped.length ? ` (${skipped.length} já existiam)` : ''}`
          : `Núcleo já existe em ${relOut}/ — nada a fazer (use --overwrite p/ regenerar)`,
      fix_hint: !withRunbook && !dryRun
        ? 'Preencha o frontmatter/corpo. runbook.md é opcional: rode com --with-runbook se a feature tem deploy/flag/secret/cron.'
        : null,
      details: [
        ...created.map((c) => `+ ${c}`),
        ...skipped.map((s) => `= ${s} (existente)`),
      ],
      open_questions: [],
    };
  },
};
