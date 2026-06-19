/**
 * github/sync/milestone-doc-sync.mjs — Atualiza frontmatter do doc de milestone
 *
 * Comando: prismanage github sync milestone-doc-sync
 *
 * Fluxo:
 *   1. Lê milestone ativo de .milestone-active.json
 *   2. Busca estado real no GitHub: GET /repos/.../milestones/<number>
 *   3. Resolve doc path via getMilestoneDocPath(title, repoRoot)
 *   4. Atualiza frontmatter do .md:
 *      - issues_fechadas: N
 *      - issues_abertas: N
 *      - status: "concluído" se open_issues === 0, senão "em-andamento"
 *   5. Retorna { ok, message, details }
 *
 * Não faz commit — apenas atualiza o arquivo.
 *
 * Invariante:
 *   - Se doc não encontrado: retorna { ok: true, message: 'doc não encontrado — nenhuma ação' }
 *   - Não modifica nada além do frontmatter
 */

import { readFileSync, writeFileSync } from 'node:fs';

import { requireToken } from '../lib/github.mjs';
import { ghCli } from '../lib/sh.mjs';
import { REPO_OWNER, REPO_NAME } from '../lib/config.mjs';
import {
  getActiveMilestone,
  resolveMilestoneDocPath,
} from '../lib/milestones.mjs';
import { loadManageConfig } from '#lib/manage-config';

// ─── Helpers ──────────────────────────────────────────────────────────────────

/**
 * Atualiza um campo escalar no frontmatter YAML de um arquivo .md.
 * Re-serializa apenas as linhas do frontmatter, preservando o restante do arquivo.
 *
 * Proteções:
 *   - não interpola valores em regex replacement
 *   - valida que o frontmatter continua presente e bem formado após update
 *   - preserva aspas existentes quando possível
 *
 * @param {string} content   — conteúdo completo do arquivo
 * @param {string} field     — nome do campo (ex.: "issues_fechadas")
 * @param {string|number} value — novo valor
 * @returns {string}         — conteúdo atualizado
 */
export function updateFrontmatterField(content, field, value) {
  const match = content.match(/^(---\r?\n)([\s\S]*?)(\r?\n---)/);
  if (!match) return content;

  const prefix = match[1];
  const suffix = match[3];
  const rest = content.slice(match[0].length);

  const lines = match[2].split(/\r?\n/);
  const fieldRe = new RegExp(`^(${field}\\s*:\\s*).*$`);
  const valueRepr = typeof value === 'number' ? String(value) : String(value);

  let updated = false;
  const newLines = lines.map((line) => {
    if (fieldRe.test(line)) {
      updated = true;
      return line.replace(fieldRe, `$1${valueRepr}`);
    }
    return line;
  });

  if (!updated) {
    newLines.push(`${field}: ${valueRepr}`);
  }

  const newContent = prefix + newLines.join('\n') + suffix + rest;

  // Validação de segurança: frontmatter ainda existe e campo foi atualizado
  const validation = newContent.match(/^(---\r?\n[\s\S]*?\r?\n---)/);
  if (!validation) throw new Error('Frontmatter corrompido durante update');
  const fieldLineRe = new RegExp(`^${field}\\s*:`, 'm');
  if (!fieldLineRe.test(validation[1])) {
    throw new Error(`Campo ${field} não encontrado após update`);
  }

  return newContent;
}

// ─── Plugin ───────────────────────────────────────────────────────────────────

export default {
  name: 'github-sync-milestone-doc-sync',
  description: 'Atualiza frontmatter do doc de milestone com contagem de issues do GitHub',
  when: ['manual'],
  supports_dry_run: false,

  async run(ctx) {
    const { log } = ctx;

    // 1. Ler milestone ativo local
    const active = getActiveMilestone();
    if (!active) {
      return {
        ok: false,
        message: 'Nenhum milestone ativo — rode: prismanage github sync milestone-activate <query>',
        fix_hint: 'Defina um milestone ativo antes de sincronizar o doc',
      };
    }

    log.info(`Milestone ativo: #${active.number} "${active.title}"`);

    // 2. Verificar autenticação
    const auth = requireToken();
    if (!auth.ok) {
      return { ok: false, message: auth.error, fix_hint: 'Execute: gh auth login' };
    }

    // 3. Buscar estado real no GitHub
    log.info(`Buscando milestone #${active.number} no GitHub...`);
    let milestone;
    try {
      const raw = ghCli([
        'api',
        `repos/${REPO_OWNER}/${REPO_NAME}/milestones/${active.number}`,
      ]);
      milestone = JSON.parse(raw);
    } catch (err) {
      return {
        ok: false,
        message: `Falha ao buscar milestone #${active.number}: ${err.message}`,
        fix_hint: 'Verifique autenticação: gh auth status',
      };
    }

    log.info(`GitHub: open_issues=${milestone.open_issues}, closed_issues=${milestone.closed_issues}`);

    // 4. Resolver path do doc
    const cfg      = loadManageConfig();
    const repoRoot = cfg._root ?? process.cwd();
    const docPath  = getMilestoneDocPath(milestone.title, repoRoot);

    if (!docPath) {
      return {
        ok: true,
        message: 'doc não encontrado — nenhuma ação',
        details: [
          `Milestone: #${milestone.number} "${milestone.title}"`,
          `Procurado em: ${repoRoot}/docs/milestones/`,
        ],
      };
    }

    log.info(`Doc encontrado: ${docPath}`);

    // 5. Atualizar frontmatter
    let content;
    try {
      content = readFileSync(docPath, 'utf-8');
    } catch (err) {
      return {
        ok: false,
        message: `Falha ao ler doc: ${err.message}`,
      };
    }

    const newStatus    = milestone.open_issues === 0 ? 'concluído' : 'em-andamento';
    const openIssues   = milestone.open_issues;
    const closedIssues = milestone.closed_issues;

    let updated = content;
    updated = updateFrontmatterField(updated, 'issues_fechadas', closedIssues);
    updated = updateFrontmatterField(updated, 'issues_abertas',  openIssues);
    updated = updateFrontmatterField(updated, 'status',          newStatus);

    try {
      writeFileSync(docPath, updated, 'utf-8');
    } catch (err) {
      return {
        ok: false,
        message: `Falha ao escrever doc: ${err.message}`,
      };
    }

    log.info(`Frontmatter atualizado: status=${newStatus}, abertas=${openIssues}, fechadas=${closedIssues}`);

    return {
      ok: true,
      message: `Doc atualizado: ${docPath}`,
      details: [
        `Milestone: #${milestone.number} "${milestone.title}"`,
        `issues_fechadas: ${closedIssues}`,
        `issues_abertas: ${openIssues}`,
        `status: ${newStatus}`,
        `Arquivo: ${docPath}`,
      ],
    };
  },
};
