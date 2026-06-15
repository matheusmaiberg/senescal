/**
 * docs/check/prd-convention.mjs
 *
 * Valida que todos os arquivos em docs/projeto/prds/ seguem a convencao:
 *   - Pastas: (NN) {nome}   (regex: /^\(\d+\) .+/)
 *   - Arquivos: {tipo}.{artifact}.{funcionalidade}.md
 *   - Tipos validos: feat | fix | chore | refactor | docs
 *   - Artifacts validos: prd | tasks | revisions
 *   - Triplete: para cada funcionalidade numa pasta, os 3 artifacts devem existir
 *   - Secoes obrigatorias em *.prd.*: ## 1. Problema, ## 2. Objetivo, etc.
 *
 * Comando: prismanage docs check prd-convention
 * severity: 'warn' — educa sem bloquear
 * when: ['manual', 'pre-commit']
 */

import fsSync from 'node:fs';
import nodePath from 'node:path';

const PRDS_DIR = nodePath.join('docs', 'projeto', 'prds');
const SKIP_DIRS = new Set(['_convention']);

const VALID_TIPOS = new Set(['feat', 'fix', 'chore', 'refactor', 'docs']);
const VALID_ARTIFACTS = new Set(['prd', 'tasks', 'revisions']);

// (NN) qualquer-nome
const FOLDER_RE = /^\(\d+\) .+/;

// tipo.artifact.funcionalidade.md — todos kebab-case, sem maiusculas
const FILE_RE = /^([a-z]+)\.([a-z]+)\.([a-z0-9-]+)\.md$/;

const REQUIRED_PRD_SECTIONS = [
  '## 1. Problema',
  '## 2. Objetivo',
  '## 3. Implementacao',
  '## 4. Criterio de aceite',
];

// ─── helpers ──────────────────────────────────────────────────────────────────

function readFileSafe(filePath) {
  try { return fsSync.readFileSync(filePath, 'utf8'); }
  catch { return null; }
}

function readdirSafe(dirPath) {
  try { return fsSync.readdirSync(dirPath, { withFileTypes: true }); }
  catch { return null; }
}

// ─── plugin ───────────────────────────────────────────────────────────────────

export default {
  name: 'check-prd-convention',
  description: 'Valida nomeação, triplete e seções obrigatórias em docs/projeto/prds/',
  severity: 'warn',
  when: ['manual', 'pre-commit'],

  async run({ log, paths }) {
    const prdsDir = nodePath.join(paths.root, PRDS_DIR);

    if (!fsSync.existsSync(prdsDir)) {
      return { ok: true, message: 'docs/projeto/prds/ nao existe — nada a validar' };
    }

    const errors = [];
    const openQuestions = [];

    // triplets[folderName][funcionalidade] = Set<artifact>
    const triplets = {};

    const rootEntries = readdirSafe(prdsDir);
    if (!rootEntries) {
      return { ok: false, message: `Erro ao ler ${PRDS_DIR}` };
    }

    // ── arquivos soltos na raiz (nao deveriam existir) ────────────────────────
    for (const entry of rootEntries) {
      if (entry.isFile() && !entry.name.startsWith('.')) {
        const rel = `${PRDS_DIR}/${entry.name}`;
        errors.push(`${rel}: arquivo na raiz de prds/ (deve estar dentro de uma pasta (NN) nome)`);
      }
    }

    // ── pastas ────────────────────────────────────────────────────────────────
    for (const entry of rootEntries) {
      if (!entry.isDirectory()) continue;
      if (SKIP_DIRS.has(entry.name)) continue;
      if (entry.name.startsWith('.')) continue;

      const folderRel = `${PRDS_DIR}/${entry.name}`;

      // 1. Nome da pasta
      if (!FOLDER_RE.test(entry.name)) {
        errors.push(`${folderRel}/: pasta com nome invalido (esperado: (NN) nome)`);
        continue;
      }

      triplets[entry.name] = {};
      const folderPath = nodePath.join(prdsDir, entry.name);
      const files = readdirSafe(folderPath);

      if (!files) {
        openQuestions.push(`${folderRel}/: erro ao listar arquivos`);
        continue;
      }

      for (const file of files) {
        if (!file.isFile()) continue;
        if (file.name.startsWith('.')) continue;

        const fileRel = `${folderRel}/${file.name}`;
        const match = FILE_RE.exec(file.name);

        // 2. Padrao do nome do arquivo
        if (!match) {
          errors.push(`${fileRel}: nome invalido (esperado: {tipo}.{artifact}.{funcionalidade}.md)`);
          continue;
        }

        const [, tipo, artifact, funcionalidade] = match;

        // 3. Tipo valido
        if (!VALID_TIPOS.has(tipo)) {
          errors.push(`${fileRel}: tipo invalido "${tipo}" (validos: ${[...VALID_TIPOS].join(' | ')})`);
        }

        // 4. Artifact valido
        if (!VALID_ARTIFACTS.has(artifact)) {
          errors.push(`${fileRel}: artifact invalido "${artifact}" (validos: ${[...VALID_ARTIFACTS].join(' | ')})`);
        }

        // 5. Rastrear triplete
        if (!triplets[entry.name][funcionalidade]) {
          triplets[entry.name][funcionalidade] = new Set();
        }
        triplets[entry.name][funcionalidade].add(artifact);

        // 6. Secoes obrigatorias em *.prd.*
        if (artifact === 'prd') {
          const content = readFileSafe(nodePath.join(folderPath, file.name));
          if (!content) {
            openQuestions.push(`${fileRel}: erro ao ler arquivo`);
          } else {
            const missing = REQUIRED_PRD_SECTIONS.filter(s => !content.includes(s));
            if (missing.length > 0) {
              errors.push(`${fileRel}: secoes obrigatorias ausentes: ${missing.join(', ')}`);
            }
          }
        }
      }
    }

    // ── completude do triplete ─────────────────────────────────────────────────
    for (const [folder, funcs] of Object.entries(triplets)) {
      for (const [func, artifacts] of Object.entries(funcs)) {
        const missing = [...VALID_ARTIFACTS].filter(a => !artifacts.has(a));
        if (missing.length > 0) {
          errors.push(
            `${PRDS_DIR}/${folder}/: funcionalidade "${func}" incompleta — faltam: ${missing.map(a => `*.${a}.*`).join(', ')}`
          );
        }
      }
    }

    const totalFuncs = Object.values(triplets).reduce(
      (acc, funcs) => acc + Object.keys(funcs).length, 0
    );
    log.info(`${totalFuncs} funcionalidade(s) em ${Object.keys(triplets).length} pasta(s) verificada(s)`);

    if (errors.length > 0) {
      return {
        ok: false,
        message: `${errors.length} violacao(oes) na convencao de PRDs`,
        fix_hint: 'prismanage docs make prd <tipo> <funcionalidade> <branch> cria os 3 arquivos corretos',
        details: errors,
        open_questions: openQuestions,
      };
    }

    return {
      ok: true,
      message: `${totalFuncs} funcionalidade(s) validada(s) — tudo conforme a convencao`,
      open_questions: openQuestions,
    };
  },
};
