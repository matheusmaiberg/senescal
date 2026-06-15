/**
 * docs/make/prd.mjs
 *
 * Scaffolda PRD completo: arquivos + branch + commit + push + issue + board.
 *
 * Uso:
 *   prismanage docs make prd <tipo> <funcionalidade> <branch>
 *
 * Exemplos:
 *   prismanage docs make prd fix utms-spa analytics
 *   prismanage docs make prd feat widgets-home seo
 *   prismanage docs make prd chore prd-convention prd-convention --dry-run
 *
 * Fluxo determinístico:
 *   1. Cria triplete prd + tasks + revisions a partir dos templates
 *   2. Cria ou faz checkout da branch <branch>
 *   3. Commit dos arquivos na branch
 *   4. Push e publica a branch
 *   5. Cria GitHub Issue com título "{tipo}: {titulo}"
 *   6. Adiciona a issue ao board (GitHub Projects)
 *   7. Seta o campo Type no board
 *   8. Atualiza o PRD com o número da issue
 *   9. Commit final + push
 *
 * when: ['manual']
 */

import fsSync from 'node:fs';
import os from 'node:os';
import nodePath from 'node:path';

import {
  requireToken,
  findIssueByNumber,
  setType,
  runSync,
} from '../../github/lib/graphql.mjs';

import { PROJECT_NUMBER, TYPE_OPTIONS } from '../../github/lib/config.mjs';

const PRDS_DIR = nodePath.join('docs', 'projeto', 'prds');
const CONVENTION_SUBDIR = '_convention';
const ARTIFACTS = ['prd', 'tasks', 'revisions'];
const VALID_TIPOS = new Set(['feat', 'fix', 'chore', 'refactor', 'docs']);
const FOLDER_RE = /^\((\d+)\) .+/;

// ─── helpers ──────────────────────────────────────────────────────────────────

function nextFolderNumber(prdsDir) {
  let entries;
  try { entries = fsSync.readdirSync(prdsDir, { withFileTypes: true }); }
  catch { return '00'; }

  const nums = entries
    .filter(e => e.isDirectory())
    .map(e => { const m = FOLDER_RE.exec(e.name); return m ? parseInt(m[1], 10) : -1; })
    .filter(n => n >= 0);

  const next = nums.length > 0 ? Math.max(...nums) + 1 : 0;
  return String(next).padStart(2, '0');
}

function findExistingFolder(prdsDir, branch) {
  let entries;
  try { entries = fsSync.readdirSync(prdsDir, { withFileTypes: true }); }
  catch { return null; }

  const needle = branch.toLowerCase();
  const found = entries.find(
    e => e.isDirectory() && FOLDER_RE.test(e.name) && e.name.toLowerCase().includes(needle)
  );
  return found ? found.name : null;
}

function slugToTitle(slug) {
  return slug.split('-').map(w => w.charAt(0).toUpperCase() + w.slice(1)).join(' ');
}

function applyTemplate(template, vars) {
  return template
    .replace(/\{tipo\}/g, vars.tipo)
    .replace(/\{titulo\}/g, vars.titulo)
    .replace(/\{funcionalidade\}/g, vars.funcionalidade)
    .replace(/\{nome-branch\}/g, vars.branch)
    .replace(/YYYY-MM-DD/g, vars.date);
}

function gitSafe(cmd, cwd) {
  try { return runSync(cmd, { cwd }); }
  catch { return null; }
}

// ─── plugin ───────────────────────────────────────────────────────────────────

export default {
  name: 'make-prd',
  description: 'Scaffolda PRD completo: arquivos + branch + issue + board (tudo vinculado)',
  when: ['manual'],
  supports_dry_run: true,

  async run({ log, paths, args }) {
    const [pos0, pos1, pos2] = args.positional ?? [];
    const tipo           = args.flags.tipo   ?? args.flags.t ?? pos0;
    const funcionalidade = args.flags.func   ?? args.flags.f ?? pos1;
    const branch         = args.flags.branch ?? args.flags.b ?? pos2;
    const dryRun         = args.dryRun ?? false;

    // ── validação ─────────────────────────────────────────────────────────────

    if (!tipo || !funcionalidade || !branch) {
      return {
        ok: false,
        message: 'Argumentos obrigatorios: <tipo> <funcionalidade> <branch>',
        fix_hint: 'prismanage docs make prd fix utms-spa analytics',
        details: [
          `tipo:           ${tipo ?? '(vazio)'}`,
          `funcionalidade: ${funcionalidade ?? '(vazio)'}`,
          `branch:         ${branch ?? '(vazio)'}`,
        ],
      };
    }

    if (!VALID_TIPOS.has(tipo)) {
      return {
        ok: false,
        message: `Tipo invalido: "${tipo}"`,
        fix_hint: `Tipos validos: ${[...VALID_TIPOS].join(' | ')}`,
      };
    }

    if (!/^[a-z0-9-]+$/.test(funcionalidade)) {
      return {
        ok: false,
        message: `funcionalidade deve ser kebab-case: "${funcionalidade}"`,
        fix_hint: 'Ex: utms-spa, orders-api, prd-convention',
      };
    }

    if (!/^[a-z0-9-]+$/.test(branch)) {
      return {
        ok: false,
        message: `branch deve ser kebab-case: "${branch}"`,
        fix_hint: 'Ex: analytics, seo, multitenancy',
      };
    }

    // ── resolver pasta ────────────────────────────────────────────────────────

    const prdsDir = nodePath.join(paths.root, PRDS_DIR);

    if (!fsSync.existsSync(prdsDir)) {
      return {
        ok: false,
        message: `Diretorio nao encontrado: ${PRDS_DIR}`,
        fix_hint: 'Certifique-se de que docs/projeto/prds/ existe no projeto',
      };
    }

    const existingFolder = findExistingFolder(prdsDir, branch);
    let folderName;

    if (existingFolder) {
      folderName = existingFolder;
      log.info(`Usando pasta existente: ${folderName}`);
    } else {
      const nn = nextFolderNumber(prdsDir);
      folderName = `(${nn}) ${branch}`;
      log.info(`Nova pasta: ${folderName}`);
    }

    const folderPath    = nodePath.join(prdsDir, folderName);
    const conventionDir = nodePath.join(prdsDir, CONVENTION_SUBDIR);
    const titulo        = slugToTitle(funcionalidade);

    const vars = {
      tipo,
      titulo,
      funcionalidade,
      branch,
      date: new Date().toISOString().slice(0, 10),
    };

    // ── 1. Criar arquivos ─────────────────────────────────────────────────────

    const created = [];
    const skipped = [];

    for (const artifact of ARTIFACTS) {
      const fileName = `${tipo}.${artifact}.${funcionalidade}.md`;
      const filePath = nodePath.join(folderPath, fileName);
      const relPath  = `${PRDS_DIR}/${folderName}/${fileName}`.replace(/\\/g, '/');

      if (fsSync.existsSync(filePath)) {
        log.info(`Ja existe, pulando: ${relPath}`);
        skipped.push(relPath);
        continue;
      }

      const templatePath = nodePath.join(conventionDir, `template.${artifact}.md`);
      let templateContent;
      try {
        templateContent = fsSync.readFileSync(templatePath, 'utf8');
      } catch {
        return {
          ok: false,
          message: `Template nao encontrado: _convention/template.${artifact}.md`,
          fix_hint: `Verifique se ${PRDS_DIR}/_convention/ existe com os 3 templates`,
        };
      }

      const content = applyTemplate(templateContent, vars);

      if (dryRun) {
        log.info(`[dry-run] Criaria: ${relPath}`);
        created.push(`[dry-run] ${relPath}`);
        continue;
      }

      fsSync.mkdirSync(folderPath, { recursive: true });
      fsSync.writeFileSync(filePath, content, 'utf8');
      log.success(`Criado: ${relPath}`);
      created.push(relPath);
    }

    if (dryRun) {
      return {
        ok: true,
        result: 'dry-run',
        message: `[dry-run] ${created.length} arquivo(s) seriam criados`,
        details: [
          ...created,
          '',
          `[dry-run] Branch: ${branch}`,
          `[dry-run] Issue: ${tipo}: ${titulo}`,
          `[dry-run] Board: adicionaria ao projeto #${PROJECT_NUMBER}`,
          `[dry-run] Draft PR: "${tipo}: ${titulo}"`,
        ],
      };
    }

    if (created.length === 0 && skipped.length > 0) {
      return {
        ok: true,
        result: 'exists',
        message: `Todos os arquivos ja existem para "${tipo}.*.${funcionalidade}"`,
        details: skipped,
      };
    }

    const actions = [...created];

    // ── 2. Branch ─────────────────────────────────────────────────────────────

    const originalBranch = gitSafe('git branch --show-current', paths.root) ?? 'master';
    const branchExists   = gitSafe(`git show-ref refs/heads/${branch}`, paths.root) !== null;

    if (!branchExists) {
      runSync(`git checkout -b ${branch}`, { cwd: paths.root });
      log.success(`Branch criada: ${branch}`);
      actions.push(`✓ Branch criada: ${branch}`);
    } else if (originalBranch !== branch) {
      runSync(`git checkout ${branch}`, { cwd: paths.root });
      log.info(`Branch existente: ${branch}`);
      actions.push(`· Branch existente: ${branch}`);
    } else {
      actions.push(`· Branch atual: ${branch}`);
    }

    // ── 3. Commit dos arquivos ────────────────────────────────────────────────

    runSync(`git add "${folderPath}"`, { cwd: paths.root });
    try {
      runSync(
        `git commit -m "docs: scaffold PRD ${tipo}.*.${funcionalidade} em ${branch}"`,
        { cwd: paths.root }
      );
      log.success('Arquivos commitados');
    } catch {
      log.info('Nada novo para commitar (arquivos ja existiam)');
    }

    // ── 4. Push da branch ─────────────────────────────────────────────────────

    try {
      runSync(`git push -u origin ${branch}`, { cwd: paths.root });
      log.success(`Push: origin/${branch}`);
      actions.push(`✓ Push: origin/${branch}`);
    } catch (err) {
      log.warn(`Push falhou: ${err.message}`);
      actions.push(`⚠ Push falhou`);
    }

    // ── 5–8. GitHub: issue + board + type + link ──────────────────────────────

    let hasGitHub = true;
    try { requireToken(); } catch { hasGitHub = false; }

    if (!hasGitHub) {
      log.warn('GitHub não autenticado — pulando issue, board e type');
      actions.push('○ GitHub: não autenticado (rode: gh auth login)');
      return { ok: true, message: `PRD criado, branch publicada`, details: actions };
    }

    // 5. Criar issue
    const issueTitle = `${tipo}: ${titulo}`;
    const issueBody  = [
      `**PRD:** \`${PRDS_DIR}/${folderName}/${tipo}.prd.${funcionalidade}.md\``,
      `**Branch:** \`${branch}\``,
      '',
      `_Scaffolded via \`prismanage docs make prd\`_`,
    ].join('\n');

    const tmpFile = nodePath.join(os.tmpdir(), `prd-issue-${Date.now()}.md`);
    fsSync.writeFileSync(tmpFile, issueBody, 'utf-8');

    let issueUrl    = null;
    let issueNumber = null;

    try {
      issueUrl    = runSync(`gh issue create --title "${issueTitle}" --body-file "${tmpFile}"`, { cwd: paths.root });
      issueNumber = issueUrl.match(/\/issues\/(\d+)$/)?.[1] ?? null;
      log.success(`Issue #${issueNumber}: ${issueUrl}`);
      actions.push(`✓ Issue #${issueNumber}: ${issueUrl}`);
    } catch (err) {
      log.warn(`Issue: ${err.message}`);
      actions.push(`⚠ Issue: falhou — ${err.message}`);
    } finally {
      try { fsSync.unlinkSync(tmpFile); } catch { /* ignorar */ }
    }

    if (!issueNumber) {
      return { ok: true, message: `PRD criado, branch publicada, issue falhou`, details: actions };
    }

    // 6. Adicionar ao board
    try {
      runSync(`gh project item-add ${PROJECT_NUMBER} --owner "@me" --url ${issueUrl}`, { cwd: paths.root });
      log.success(`Board #${PROJECT_NUMBER}: adicionado`);
      actions.push(`✓ Board #${PROJECT_NUMBER}: adicionado`);
    } catch (err) {
      log.warn(`Board: ${err.message}`);
      actions.push(`⚠ Board: falhou`);
    }

    // 7. Setar Type (aguarda propagação GraphQL)
    await new Promise(r => setTimeout(r, 2000));
    try {
      const issueData = findIssueByNumber(Number(issueNumber));
      const typeId    = TYPE_OPTIONS[tipo] ?? TYPE_OPTIONS['chore'];
      if (typeId && issueData?.itemId) {
        setType(issueData.itemId, typeId);
        log.success(`Type: ${tipo}`);
        actions.push(`✓ Type: ${tipo}`);
      }
    } catch (err) {
      log.warn(`Type: ${err.message}`);
    }

    // 7.5. Criar draft PR para desbloquear o segundo push (hook exige PR aberto)
    const prTmpFile = nodePath.join(os.tmpdir(), `prd-pr-${Date.now()}.md`);
    const prBody = [
      `Closes #${issueNumber}`,
      '',
      `**PRD:** \`${PRDS_DIR}/${folderName}/${tipo}.prd.${funcionalidade}.md\``,
      `**Branch:** \`${branch}\``,
      '',
      `_Scaffolded via \`prismanage docs make prd\`_`,
    ].join('\n');
    fsSync.writeFileSync(prTmpFile, prBody, 'utf-8');

    let prUrl = null;
    try {
      prUrl = runSync(
        `gh pr create --draft --title "${tipo}: ${titulo}" --body-file "${prTmpFile}"`,
        { cwd: paths.root }
      );
      log.success(`Draft PR: ${prUrl}`);
      actions.push(`✓ Draft PR: ${prUrl}`);
    } catch (err) {
      log.warn(`Draft PR: ${err.message}`);
      actions.push(`⚠ Draft PR falhou — segundo push pode ser bloqueado`);
    } finally {
      try { fsSync.unlinkSync(prTmpFile); } catch { /* ignorar */ }
    }

    // 8. Atualizar PRD com número da issue e commitar
    const prdPath = nodePath.join(folderPath, `${tipo}.prd.${funcionalidade}.md`);
    try {
      let content = fsSync.readFileSync(prdPath, 'utf8');
      content = content.replace(
        /(> \*\*Branch:\*\*[^\n]+)/,
        `$1\n> **Issue:** #${issueNumber}`
      );
      fsSync.writeFileSync(prdPath, content, 'utf8');

      runSync(`git add "${prdPath}"`, { cwd: paths.root });
      runSync(
        `git commit -m "docs: link issue #${issueNumber} to ${tipo}.${funcionalidade}"`,
        { cwd: paths.root }
      );
      runSync(`git push`, { cwd: paths.root });
      log.success(`PRD atualizado com Issue #${issueNumber}`);
      actions.push(`✓ PRD linkado: Issue #${issueNumber}`);
    } catch (err) {
      log.warn(`Link issue no PRD: ${err.message}`);
    }

    return {
      ok: true,
      result: 'created',
      message: `PRD criado — branch ${branch}, issue #${issueNumber}, draft PR, board #${PROJECT_NUMBER}`,
      details: actions,
    };
  },
};
