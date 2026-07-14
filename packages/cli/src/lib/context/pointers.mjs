/**
 * lib/context/pointers.mjs — Validação de ponteiro (CTX-008, TG-05).
 *
 * QUANDO o packet referencia um arquivo, glob ou id EARS, este módulo resolve
 * o alvo contra o repo (fs) / spec (ears.md) e marca o item como `stale`
 * (via `markStale` de packet.mjs) quando o alvo não existe mais. Nunca
 * inventa um modelo paralelo de "morto" — reusa o campo `stale` que já
 * existe no `ContextItem` (TG-02) e reconstrói o packet com `makeContextPacket`.
 *
 * Camada lib/context/ — sem rede, sem import de github/lib/* (CTX-017). fs
 * local é permitido aqui (é literalmente o job deste módulo); root/conteúdo
 * de ears.md são injetados pelo chamador (seam testável, igual a specs.mjs).
 */

import nodePath from 'node:path';
import fsSync from 'node:fs';

import { glob } from '../fs.mjs';
import { SOURCE_KIND, PROVENANCE, markStale, makeSection, makeContextPacket } from './packet.mjs';

const POINTER_RESOLVERS = new Set([SOURCE_KIND.PATH, SOURCE_KIND.GLOB, SOURCE_KIND.EARS_ID]);

// Mesma convenção usada em content/check/{translations,internal-links,frontmatter,
// duplicate-slugs,draft-access}.mjs (nenhum export compartilhado existe hoje — cada
// arquivo duplica o literal; centralizamos aqui só para pointers.mjs). Sem isso,
// um GLOB amplo ancorado na raiz ("**/*.mjs") casaria arquivo dentro de
// node_modules/.git e globExists() voltaria true para um alvo REAL inexistente —
// ponteiro morto passando como vivo (viola CTX-008), além de custo O(repo) por ponteiro.
export const GLOB_IGNORE = ['node_modules/**', '.git/**', '**/node_modules/**'];

function escapeRegExp(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

// ─── Resolução por kind ─────────────────────────────────────────────────────

/**
 * true se o path existe no repo, relativo a `root`.
 * @param {string} ref — caminho relativo
 * @param {string} root — raiz do repo (seam injetável — nunca hardcoded)
 * @returns {boolean}
 */
export function pathExists(ref, root) {
  if (!ref) return false;
  return fsSync.existsSync(nodePath.join(root, ref));
}

/**
 * true se o glob casa >= 1 arquivo no repo. Reusa `glob()` de lib/fs.mjs —
 * nenhuma glob-to-regex paralela (DRY).
 * @param {string} pattern
 * @param {string} root
 * @returns {Promise<boolean>}
 */
export async function globExists(pattern, root) {
  if (!pattern) return false;
  const matches = await glob(pattern, { cwd: root, ignore: GLOB_IGNORE });
  return matches.length > 0;
}

/**
 * true se o id EARS (ex.: "CTX-008") existe no conteúdo do ears.md, casando
 * o cabeçalho canônico em negrito `**CTX-008**` (convenção de todo ears.md
 * da spec — ver docs/especificacoes/*\/ears.md). Recebe o CONTEÚDO já lido
 * (não o path) — mantém o seam determinístico, sem I/O escondido aqui.
 * @param {string} id
 * @param {string} earsContent
 * @returns {boolean}
 */
export function earsIdExists(id, earsContent) {
  if (!id || !earsContent) return false;
  return new RegExp(`\\*\\*${escapeRegExp(id)}\\*\\*`).test(earsContent);
}

/**
 * Resolve um único ponteiro (source.kind ∈ PATH|GLOB|EARS_ID) contra
 * repo/spec injetados.
 * @param {{ kind: string, ref?: string }} source
 * @param {{ root?: string, earsContent?: string|null }} [opts]
 * @returns {Promise<boolean>}
 * @throws {Error} se `kind` não é um dos 3 kinds de ponteiro reconhecidos
 */
export async function resolvePointer(source, { root = process.cwd(), earsContent = null } = {}) {
  const kind = source?.kind;
  if (!POINTER_RESOLVERS.has(kind)) {
    throw new Error(
      `resolvePointer: kind "${kind}" não é um ponteiro reconhecido (${[...POINTER_RESOLVERS].join(' | ')})`,
    );
  }
  const ref = source?.ref;
  if (kind === SOURCE_KIND.PATH) return pathExists(ref, root);
  if (kind === SOURCE_KIND.GLOB) return globExists(ref, root);
  return earsIdExists(ref, earsContent);
}

// ─── Integração ao modelo do packet (CTX-008) ──────────────────────────────

/**
 * Valida um item e retorna cópia marcada `stale` se o ponteiro morreu.
 * Invariante central (CTX-008): um ponteiro MORTO nunca sai desta função
 * como válido — ou resolve (item intocado) ou vira `markStale(item)`; não
 * há terceiro caminho silencioso. Itens não-ponteiro (fact/agent-assertion)
 * passam intocados — "resolver contra fs/ears" não se aplica a eles.
 * @param {Readonly<ContextItem>} item
 * @param {{ root?: string, earsContent?: string|null }} [opts]
 * @returns {Promise<Readonly<ContextItem>>}
 */
export async function validatePointerItem(item, opts = {}) {
  if (item.provenance !== PROVENANCE.POINTER) return item;
  const ok = await resolvePointer(item.source, opts);
  return ok ? item : markStale(item);
}

/**
 * Valida todos os itens de uma seção, marcando ponteiros mortos como stale.
 * Reconstrói via `makeSection` (nunca monta objeto de seção à mão) para
 * preservar as garantias de completude/imutabilidade do TG-02.
 * @param {Readonly<ContextSection>} section
 * @param {{ root?: string, earsContent?: string|null }} [opts]
 * @returns {Promise<Readonly<ContextSection>>}
 */
export async function validatePointersInSection(section, opts = {}) {
  const items = await Promise.all(section.items.map((item) => validatePointerItem(item, opts)));
  return makeSection({ name: section.name, completeness: section.completeness, items });
}

/**
 * Valida ponteiros em todas as seções do packet (CTX-008) e retorna um NOVO
 * packet (imutável — nunca muta o original). Reconstrói via
 * `makeContextPacket` para não inventar um packet paralelo fora das
 * garantias do TG-02 (ref/completude/frescor continuam validados).
 * @param {Readonly<ContextPacket>} packet
 * @param {{ root?: string, earsContent?: string|null }} [opts]
 * @returns {Promise<Readonly<ContextPacket>>}
 */
export async function validatePointers(packet, opts = {}) {
  const sections = await Promise.all(packet.sections.map((s) => validatePointersInSection(s, opts)));
  return makeContextPacket({
    ref: packet.ref,
    sections,
    generatedAt: packet.generatedAt,
    etag: packet.etag,
    verdicts: packet.verdicts,
  });
}
