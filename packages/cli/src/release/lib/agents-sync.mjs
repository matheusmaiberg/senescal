/**
 * release/lib/agents-sync.mjs — Gate dogfood de sincronia dos agents instalados
 * (release-ops/f1, RO-007, issue #290).
 *
 * Ao releasar o próprio CLI a partir DESTE repositório, verifica que
 * `.claude/agents/*.md` (instalados) estão sincronizados com as personas
 * concretas de `templates/claude/personas/*.md` (topo, não-recursivo —
 * `_base/` é herança e fica fora): é a fonte instalada de verdade
 * (setup/run/claude.mjs provê via personas-renderer, que grava
 * `.claude/agents/<nome>.md` e carimba versão#revisão a partir da persona
 * concreta). `templates/claude/agents/` é espelho congelado e NÃO é a fonte.
 *
 * Procedência: os templates vêm do pacote sendo releasado
 * (`dir/templates/claude/personas` — `templates/` está em `files` do
 * package.json); sem `dir`, fallback para `PACKAGE_ROOT/templates/claude/
 * personas`. Para cada persona, o agent instalado correspondente precisa
 * existir e carregar a versão ATUAL do pacote em `dir` (pré-bump) com a mesma
 * `agent_revision` da persona (mesmo corte `want = versão#revisão` de
 * setup/run/claude.mjs).
 *
 * Fora do caso dogfood a checagem é no-op: NÃO é um gate genérico para
 * qualquer projeto/target. Agrega problems[] no mesmo padrão de
 * validateReadiness (release/lib/ready.mjs): entradas inválidas (não-string/
 * vazias) retornam false/[] e erros de leitura viram problems[] (templates:
 * fail-closed) ou [] quando o manifesto de `dir` está ilegível (o problema
 * já é reportado pela seção "Manifesto do target").
 */

import fs from 'node:fs';
import path from 'node:path';
import { PACKAGE_ROOT } from '../../_engine/root.mjs';
import { frontmatterVersion } from '../../lib/agent-versioning.mjs';

// Nome npm atual do próprio CLI (packages/cli/package.json). O nome legado
// `prismanage` do playbook original não existe mais pós-rename (#287).
const DOGFOOD_PACKAGE_NAME = '@matheusmaiberg/senescal';

const FALLBACK_PERSONAS_DIR = path.join(PACKAGE_ROOT, 'templates', 'claude', 'personas');

function readPackageJson(dir) {
  try {
    return JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8'));
  } catch {
    return null;
  }
}

/**
 * Normaliza para comparação: resolve + realpath quando o path existe
 * (precedente de _engine/root.mjs `normalizeCase`, via realpathSync.native);
 * no win32 a comparação é case-insensitive.
 */
function normalizeForCompare(p) {
  const resolved = path.resolve(p);
  let normalized = resolved;
  try {
    normalized = fs.realpathSync.native(resolved);
  } catch {
    // path inexistente — fica o resolve (a leitura do manifesto falha depois)
  }
  return process.platform === 'win32' ? normalized.toLowerCase() : normalized;
}

/** Caminho de exibição relativo a `dir`/`root` quando sob eles (sem vazar absoluto). */
function displayPath(absPath, bases) {
  for (const base of bases) {
    if (typeof base !== 'string' || !base) continue;
    const rel = path.relative(path.resolve(base), path.resolve(absPath));
    if (rel && !rel.startsWith('..' + path.sep) && rel !== '..') {
      return rel.split(path.sep).join('/');
    }
  }
  return 'templates/claude/personas';
}

/**
 * true SOMENTE quando o target sendo releasado é o próprio CLI (`npm`,
 * pacote `@matheusmaiberg/senescal`) a partir da raiz DESTE monorepo (`dir`
 * dentro de `root` — no uso real `dir` é `root/packages/cli`, não o próprio
 * `root`, cujo package.json é o monorepo). Qualquer outro caso (outro pacote,
 * outro target, ou este pipeline rodando num projeto CONSUMIDOR) retorna
 * false — a checagem é estritamente dogfood, não um gate genérico.
 * Entradas não-string/vazias → false (nunca lança por argumento inválido).
 *
 * @param {{ root: string, dir: string, target: { slug?: string } }} opts
 * @returns {boolean}
 */
export function isDogfoodCliRelease({ root, dir, target } = {}) {
  if (typeof root !== 'string' || typeof dir !== 'string' || !root || !dir) return false;
  if (target?.slug !== 'npm') return false;

  const normalizedRoot = normalizeForCompare(root);
  const normalizedDir = normalizeForCompare(dir);
  const insideRoot =
    normalizedDir === normalizedRoot ||
    normalizedDir.startsWith(normalizedRoot + path.sep);
  if (!insideRoot) return false;

  return readPackageJson(path.resolve(dir))?.name === DOGFOOD_PACKAGE_NAME;
}

/**
 * Compara `.claude/agents/*.md` (em `root`, instalados) × personas concretas
 * `templates/claude/personas/*.md` (topo) do pacote em `dir`.
 * Retorna problems[] (vazio = sincronizado).
 *
 * A versão esperada é a do package.json em `dir` (pacote sendo releasado,
 * pré-bump) — NÃO a de PACKAGE_ROOT. Se `dir` não for informado/legível ou o
 * manifesto estiver ilegível, retorna [] (o problema já é reportado pela
 * seção "Manifesto do target" de validateReadiness). Entradas não-string
 * retornam [] em vez de lançar.
 *
 * @param {string} root — raiz do repositório (absoluto)
 * @param {{ dir?: string, templatesDir?: string }} [opts]
 * @returns {string[]}
 */
export function checkInstalledAgentsSync(root, opts = {}) {
  const problems = [];
  if (typeof root !== 'string' || !root) return problems;

  const { dir, templatesDir } = opts ?? {};
  if (dir !== undefined && typeof dir !== 'string') return problems;
  if (templatesDir !== undefined && typeof templatesDir !== 'string') return problems;

  const expectedVersion = dir ? readPackageJson(path.resolve(dir))?.version : null;
  if (typeof expectedVersion !== 'string' || !expectedVersion) return problems;

  const resolvedTemplatesDir =
    templatesDir ??
    (dir
      ? path.join(path.resolve(dir), 'templates', 'claude', 'personas')
      : FALLBACK_PERSONAS_DIR);

  let templates;
  try {
    templates = fs
      .readdirSync(resolvedTemplatesDir, { withFileTypes: true })
      .filter((entry) => entry.isFile() && entry.name.endsWith('.md'))
      .map((entry) => entry.name)
      .sort();
  } catch (err) {
    problems.push(
      `agents-sync: templates não legíveis (${displayPath(resolvedTemplatesDir, [dir, root])}: ${(err.code ?? 'erro de leitura')}) — pacote incompleto, reinstale o senescal`
    );
    return problems;
  }

  for (const file of templates) {
    try {
      const installedPath = path.join(root, '.claude', 'agents', file);
      if (!fs.existsSync(installedPath)) {
        problems.push(
          `agent .claude/agents/${file} ausente — rode "senescal setup run claude" antes de releasar`
        );
        continue;
      }

      const tplV = frontmatterVersion(
        fs.readFileSync(path.join(resolvedTemplatesDir, file), 'utf8')
      );
      const instV = frontmatterVersion(fs.readFileSync(installedPath, 'utf8'));

      // Template sem versão legível (tplV=null): compara SÓ a versão —
      // `have` sem o sufixo #revisão evita falso-positivo garantido.
      const want = tplV ? `${expectedVersion}#${tplV.revision}` : expectedVersion;
      const have =
        instV && tplV ? `${instV.version}#${instV.revision}` : (instV?.version ?? 'sem-versão');
      if (have !== want) {
        problems.push(
          `agent .claude/agents/${file} desatualizado vs template (${have} → ${want}) — rode "senescal setup run claude" antes de releasar`
        );
      }
    } catch (err) {
      problems.push(
        `agent .claude/agents/${file} ilegível (${err.code ?? 'erro de leitura'}) — rode "senescal setup run claude" antes de releasar`
      );
    }
  }

  return problems;
}
