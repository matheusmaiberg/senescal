/**
 * docs/check/conventions.mjs — Valida convenções de docs (híbrido).
 *
 * (A) Walker genérico: qualquer diretório com .conventions.yml é checado por
 *     prefixo/extensão/frontmatter (regras pontuais — capacidade futura).
 * (B) Specs config-driven: TODA pasta-feature sob `specs.root` (manage.config.json)
 *     que tenha a âncora (prd.md) deve conter os `required_files` e ter o frontmatter
 *     obrigatório no `frontmatter_file` (status.md). FONTE ÚNICA = bloco `specs`
 *     — antes a convenção vivia em .conventions.yml espalhados (validava ~nada).
 *
 * Comando: prismanage docs check conventions
 * severity: 'warn' por padrão; violações de valores de frontmatter são 'error'.
 * when: ['manual', 'pre-commit']
 */

import fsPromises from 'node:fs/promises';
import nodePath from 'node:path';
import { readText, exists } from '#lib/fs';
import { readYaml } from '#lib/yaml';
import { pickForContext } from '#lib/elicitation';
import { specsConfig, findFeatureDirs } from '#lib/specs';
import { isEmptyOrPlaceholder } from '#lib/validation';

// Arquivos e diretórios a ignorar globalmente
const GLOBAL_IGNORE = [
  'node_modules',
  '.git',
  '.claude',
];

// ─── helpers ──────────────────────────────────────────────────────────────────

/**
 * Extrai frontmatter YAML de um arquivo .md/.mdx.
 * Suporta o formato clássico delimitado por ---.
 * Suporta também campos declarados com > **Campo:** valor (formato PRD).
 *
 * @param {string} content
 * @returns {Record<string, string>}
 */
function extractFrontmatter(content) {
  const data = {};

  // Formato YAML clássico: --- \n campo: valor \n ---
  const yamlMatch = content.match(/^---\r?\n([\s\S]*?)\r?\n---/m);
  if (yamlMatch) {
    const lines = yamlMatch[1].split(/\r?\n/);
    for (const line of lines) {
      const kv = line.match(/^(\S[^:]*?)\s*:\s*(.+)$/);
      if (kv) {
        let v = kv[2].trim().replace(/\s+#.*$/, '').trim(); // tira comentário inline
        v = v.replace(/^["']|["']$/g, '');                  // tira aspas externas
        data[kv[1].trim()] = v;
      }
    }
  }

  // Formato PRD em blockquote: > **Campo:** valor
  // Ex: > **Status:** 🟡 Rascunho
  // Ex: > **Prioridade:** P1
  // Nota: o colon fica dentro do bold: **Campo:** valor
  const blockquoteRe = /^>\s+\*\*([^*:]+):\*\*\s*(.+)$/gm;
  let m;
  while ((m = blockquoteRe.exec(content)) !== null) {
    const key = m[1].trim();
    const val = m[2].trim();
    if (val) data[key] = val;
  }

  return data;
}

/**
 * Verifica se um filename respeita a lista de prefixos.
 * Retorna true se nenhum prefixo está definido, ou se o arquivo começa com um deles.
 */
function checkPrefix(filename, allowedPrefixes) {
  if (!allowedPrefixes || allowedPrefixes.length === 0) return true;
  return allowedPrefixes.some((p) => filename.startsWith(p));
}

/**
 * Verifica se a extensão do arquivo está na lista.
 */
function checkExtension(filename, allowedExtensions) {
  if (!allowedExtensions || allowedExtensions.length === 0) return true;
  const ext = nodePath.extname(filename);
  return allowedExtensions.includes(ext);
}

/**
 * Verifica se todos os campos obrigatórios estão presentes e não vazios no frontmatter.
 */
function checkFrontmatter(content, requiredFields) {
  if (!requiredFields || requiredFields.length === 0) return { ok: true, missing: [] };
  const fm = extractFrontmatter(content);
  const missing = requiredFields.filter((f) => {
    const val = fm[f];
    return val === undefined || val === null || val === '' || val === 'null';
  });
  return { ok: missing.length === 0, missing };
}

/**
 * Verifica se campos adicionais de spec estão preenchidos com valores válidos
 * (não vazios nem placeholders).
 */
function checkFrontmatterValues(content) {
  const fm = extractFrontmatter(content);
  const invalid = [];
  const fields = ['owner', 'branch', 'prefix', 'scope'];

  for (const field of fields) {
    const val = fm[field];
    if (val === undefined) continue; // campo não existe, ignora
    if (isEmptyOrPlaceholder(val)) {
      invalid.push(`${field}=${JSON.stringify(val)}`);
    }
  }

  // branch de feature não deve ser master
  const branch = fm.branch;
  if (branch && String(branch).trim().toLowerCase() === 'master') {
    invalid.push('branch=master (deve ser a branch da feature)');
  }

  return { ok: invalid.length === 0, invalid };
}

/**
 * Descobre todos os .conventions.yml no projeto recursivamente.
 * Retorna lista de { dir: string (absoluto), conventions: object }.
 */
async function discoverConventions(rootDir) {
  const results = [];

  async function walk(dir) {
    let entries;
    try {
      entries = await fsPromises.readdir(dir, { withFileTypes: true });
    } catch {
      return;
    }

    // Verifica se existe .conventions.yml neste diretório
    const conventionsFile = nodePath.join(dir, '.conventions.yml');
    try {
      await fsPromises.access(conventionsFile);
      const conventions = await readYaml(conventionsFile);
      if (conventions && typeof conventions === 'object') {
        results.push({ dir, conventions });
      }
    } catch {
      // Sem .conventions.yml aqui — continua
    }

    // Recursa em subdiretórios
    for (const entry of entries) {
      if (!entry.isDirectory()) continue;
      if (GLOBAL_IGNORE.includes(entry.name)) continue;
      if (entry.name.startsWith('.')) continue;
      await walk(nodePath.join(dir, entry.name));
    }
  }

  await walk(rootDir);
  return results;
}

// ─── plugin ──────────────────────────────────────────────────────────────────

export default {
  name: 'check-conventions',
  description: 'Valida o núcleo das specs (bloco `specs` do manage.config.json) + regras pontuais de .conventions.yml',
  severity: 'warn',
  when: ['manual', 'pre-commit'],

  async run(ctx) {
    const { log, paths } = ctx;
    const root = paths.root;
    const errors = [];
    const results = [];
    const openQuestions = [];

    function addViolation(message, severity = 'warn') {
      errors.push(message);
      results.push({
        ok: false,
        severity,
        message,
        details: [],
      });
    }

    // ── (A) Walker genérico de .conventions.yml — prefixo/extensão/frontmatter.
    // Mantido para regras pontuais futuras. required_files NÃO vem mais daqui:
    // virou config (bloco `specs` em manage.config.json). Hoje pode achar zero.
    log.info('Descobrindo .conventions.yml no projeto...');
    const conventionsDirs = await discoverConventions(root);
    if (conventionsDirs.length) {
      log.info(`${conventionsDirs.length} diretório(s) com convenções pontuais.`);
    }

    for (const { dir, conventions } of conventionsDirs) {
      const {
        allowed_prefixes,
        required_frontmatter,
        allowed_extensions,
      } = conventions;

      // Lista apenas arquivos diretos do diretório (não recursivo)
      let entries;
      try {
        entries = await fsPromises.readdir(dir, { withFileTypes: true });
      } catch {
        openQuestions.push(`${dir}: erro ao listar diretório`);
        continue;
      }

      for (const entry of entries) {
        if (!entry.isFile()) continue;

        const filename = entry.name;
        const relPath = nodePath.relative(root, nodePath.join(dir, filename)).replace(/\\/g, '/');

        // Ignora arquivos de configuração ocultos
        if (filename.startsWith('.')) continue;

        // 1. Verificação de extensão
        if (!checkExtension(filename, allowed_extensions)) {
          addViolation(
            `${relPath}: extensao invalida (permitidas: ${allowed_extensions.join(', ')})`,
            'warn'
          );
          continue; // Não faz mais verificações para este arquivo
        }

        // 2. Verificação de prefixo
        if (!checkPrefix(filename, allowed_prefixes)) {
          addViolation(
            `${relPath}: prefixo invalido (esperado: ${allowed_prefixes.join(' | ')})`,
            'warn'
          );
        }

        // 3. Verificação de frontmatter (apenas para .md e .mdx)
        const ext = nodePath.extname(filename);
        if ((ext === '.md' || ext === '.mdx') && required_frontmatter && required_frontmatter.length > 0) {
          let content;
          try {
            content = await readText(nodePath.join(dir, filename));
          } catch {
            openQuestions.push(`${relPath}: erro ao ler arquivo para validar frontmatter`);
            continue;
          }

          const { ok: fmOk, missing } = checkFrontmatter(content, required_frontmatter);
          if (!fmOk) {
            addViolation(
              `${relPath}: frontmatter faltando campo(s): ${missing.join(', ')}`,
              'warn'
            );
          }
        }
      }
    }

    // ── (B) Specs config-driven (bloco `specs`) — núcleo + frontmatter de metadados.
    // Valida TODA pasta-feature sob specs.root que tenha a âncora — independente de
    // existir .conventions.yml. optional_files (ex.: runbook.md) NÃO são exigidos.
    const cfg = specsConfig(ctx);
    const specsRoot = nodePath.join(root, cfg.root);
    if (await exists(specsRoot)) {
      const featureDirs = findFeatureDirs(specsRoot, cfg.anchor, cfg.skip_dirs);
      log.info(`${featureDirs.length} feature(s) em ${cfg.root} (núcleo via config).`);
      for (const dir of featureDirs) {
        const rel = nodePath.relative(root, dir).replace(/\\/g, '/');
        let ents;
        try {
          ents = await fsPromises.readdir(dir, { withFileTypes: true });
        } catch {
          openQuestions.push(`${rel}: erro ao listar diretório`);
          continue;
        }
        const names = new Set(ents.filter((e) => e.isFile()).map((e) => e.name));

        const missing = (cfg.required_files ?? []).filter((f) => !names.has(f));
        if (missing.length) addViolation(`${rel}/: faltam ${missing.join(', ')}`, 'warn');

        if (cfg.required_frontmatter?.length && names.has(cfg.frontmatter_file)) {
          let content = '';
          try { content = await readText(nodePath.join(dir, cfg.frontmatter_file)); } catch { /* vazio */ }
          const { ok: fmOk, missing: miss } = checkFrontmatter(content, cfg.required_frontmatter);
          if (!fmOk) addViolation(`${rel}/${cfg.frontmatter_file}: frontmatter faltando ${miss.join(', ')}`, 'warn');

          const { ok: valuesOk, invalid } = checkFrontmatterValues(content);
          if (!valuesOk) addViolation(`${rel}/${cfg.frontmatter_file}: frontmatter com valores inválidos: ${invalid.join(', ')}`, 'error');
        }
      }
    }

    log.info(`${errors.length} violacao(oes) encontrada(s).`);

    if (errors.length > 0) {
      return {
        ok: false,
        message: `${errors.length} violação(ões) de convenção`,
        fix_hint: 'núcleo incompleto → prismanage docs make spec <feature>; frontmatter → preencha o status.md',
        results,
        details: [
          ...errors,
          '',
          pickForContext('revisao', { mode: 'short' }),
        ],
        open_questions: openQuestions,
      };
    }

    return {
      ok: true,
      message: 'Specs e arquivos respeitam as convenções',
      fix_hint: null,
      details: [],
      open_questions: openQuestions,
    };
  },
};
