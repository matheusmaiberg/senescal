/**
 * tools/make/flaw.mjs — Registra UMA falha estruturada em `.senescal/falhas.md`.
 *
 * Comando: senescal tools make flaw --slug <s> --titulo <t> --onde <a:l> \
 *            --sintoma <s> --fix <f> --casa <#N> [--sev P0|P1|P2|surface] \
 *            [--origem cru-direto|handoff-humano|resultado-errado] \
 *            [--verificado "sim · fonte/data"] [--force] [--dry-run]
 *
 * Substitui o `cat >> .senescal/falhas.md` cru documentado no topo do próprio
 * inventário: valida o formato canônico, dedup por <slug> e é idempotente.
 *
 * `--origem` (opcional, sem default forçado): classifica a NATUREZA do buraco,
 * não a gravidade (isso já é `--sev`). Três valores reconhecidos:
 *
 *   - cru-direto:       o próprio agente rodou git/gh cru via Bash — o hook
 *                       `pretool-senescal-lock.mjs` OBSERVA isso e grava em
 *                       `.senescal/git-gh-cru.log` (rastro determinístico).
 *   - handoff-humano:   o agente pediu para o HUMANO rodar via `! <comando>`
 *                       (ou colar manualmente) em vez de rodar ele mesmo. Este
 *                       caso é MAIS perigoso que cru-direto: passa por FORA do
 *                       Bash tool, então nenhum hook o vê — só existe registro
 *                       se o próprio agente chamar `make flaw` na hora. Comum
 *                       com `gh` (auth interativo, mas também usado às vezes
 *                       como atalho pra escapar do lock hook) — tratar isso
 *                       como "normal" é o próprio buraco não estar coberto.
 *   - resultado-errado: um comando `senescal` existente devolveu resultado
 *                       incorreto (não é ausência de comando, é bug no wrapper).
 *
 * Nota de rota: `make` é a action válida do file-system routing (ver
 * _engine/actions.mjs). A ação semântica é "criar uma entrada de falha" — irmã
 * de `github make issue`. `log` NÃO é action válida; por isso o comando é
 * `tools make flaw`, descoberto sem registro manual.
 *
 * Estilo: funcional, zero classe nova. Erros de validação são RETORNADOS como
 * `{ ok:false, message, fix_hint }` (mesmo padrão de github/make/issue.mjs e
 * lib/validation.mjs), não lançados.
 */

import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';

import { assertNonEmpty } from '../../lib/validation.mjs';
import { withFileLock } from '#lib/file-lock';
import { createSimpleIssue as _realCreateIssue } from '../../github/lib/issue-create.mjs';
import { issuesConfig } from '../../lib/issues.mjs';

// Seam de teste — mutável via __setCreateIssueForTest(). Produção usa o real.
let _createIssue = _realCreateIssue;
/** @internal — apenas para testes. Restaura com `_realCreateIssue`. */
export function __setCreateIssueForTest(fn) { _createIssue = fn; }
export { _realCreateIssue };

// ── constantes de formato ──────────────────────────────────────────────────────

const EMDASH = '—'; // — separador slug↔título no heading canônico
const VALID_SEV = new Set(['P0', 'P1', 'P2', 'surface']);
const VALID_ORIGEM = new Set(['cru-direto', 'handoff-humano', 'resultado-errado']);
const REQUIRED = ['slug', 'titulo', 'onde', 'sintoma', 'fix', 'casa'];
/** Severidades que disparam criação automática de issue via `--open-issue`. */
const OPEN_ISSUE_SEVS = new Set(['P0', 'P1']);

/**
 * Header canônico escrito UMA vez, quando `falhas.md` ainda não existe neste
 * repositório (bootstrap automático — portável: qualquer repo que rode este
 * comando ganha a explicação de `--origem` sem depender de alguém copiar o
 * texto à mão de outro repo). Escritas subsequentes NUNCA reescrevem o header
 * (só a 1ª, ver run() abaixo).
 */
export const DEFAULT_HEADER =
  '# Falhas do senescal — inventário (append-only)\n\n' +
  '> Cada entrada é um comando que um agente precisou rodar cru (git/gh direto ou\n' +
  '> pedido ao humano via `!`) por falta de equivalente `senescal`, ou um comando\n' +
  '> `senescal` que devolveu resultado errado.\n\n' +
  '## Origem (`--origem`, opcional)\n\n' +
  '- cru-direto: agente rodou git/gh cru via Bash (rastro determinístico em `.senescal/git-gh-cru.log`).\n' +
  '- handoff-humano: agente pediu pro HUMANO rodar via `! <comando>` em vez de rodar ele mesmo —\n' +
  '  passa por FORA do Bash tool, nenhum hook vê, não entra no log. Registre na hora, não dá pra reler depois.\n' +
  '- resultado-errado: um comando `senescal` existente devolveu resultado incorreto.\n\n' +
  '## Comando de append\n\n' +
  '    senescal tools make flaw --sev <P0|P1|P2|surface> --slug <s> --titulo "..." \\\n' +
  '      --origem <cru-direto|handoff-humano|resultado-errado> \\\n' +
  '      --onde "arquivo:linha" --sintoma "..." --fix "..." --casa "<#issue>"\n';

/**
 * @typedef {Object} FlawEntry
 * @property {string} sev        Severidade — P0 | P1 | P2 | surface
 * @property {string} slug       Identificador kebab-case (chave de dedup)
 * @property {string} titulo     Título curto
 * @property {string} onde       Localização — arquivo:linha
 * @property {string} sintoma    Sintoma / hole
 * @property {string} fix        Correção proposta
 * @property {string} casa       Onde "mora" — #issue / milestone
 * @property {string} [origem]  Natureza do buraco — cru-direto | handoff-humano | resultado-errado (opcional; sem valor = não classificado, entradas antigas)
 * @property {string} verificado Estado de verificação — "sim|não · fonte/data"
 */

// ── helpers puros ───────────────────────────────────────────────────────────────

/** Coerce de valor de flag para string limpa; boolean/ausente → '' (= faltando). */
export function flagStr(v) {
  if (v === undefined || v === null || v === true || v === false) return '';
  return String(v).trim();
}

/** Escapa um literal para uso dentro de RegExp. */
function escapeRegExp(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * True se o conteúdo já contém um heading `### [..] <slug> …` (dedup por slug).
 * Casa tanto o formato com título (`### [P0] slug — título`) quanto o sem título
 * (`### [P2] slug`), sem casar prefixos (`foo` não casa `foobar`/`foo-bar`).
 * @param {string} content
 * @param {string} slug
 * @returns {boolean}
 */
export function hasFlawSlug(content, slug) {
  if (!content || !slug) return false;
  const re = new RegExp(
    `^###\\s*\\[[^\\]\\n]*\\]\\s*${escapeRegExp(slug)}\\s*(${EMDASH}|$)`,
    'm',
  );
  return re.test(content);
}

/**
 * Valida uma FlawEntry. Retorna `{ ok:true }` ou `{ ok:false, message, fix_hint }`.
 * Puro — não toca disco.
 * @param {FlawEntry} entry
 */
export function validateFlaw(entry) {
  const missing = REQUIRED.filter((k) => !assertNonEmpty(entry[k], k).ok);
  if (missing.length) {
    return {
      ok: false,
      message: `Campos obrigatórios ausentes: ${missing.join(', ')}`,
      fix_hint:
        'Uso: senescal tools make flaw --slug s --titulo t --onde a:l --sintoma s --fix f --casa #N',
    };
  }
  if (!/^[a-z0-9][a-z0-9-]*$/i.test(entry.slug)) {
    return {
      ok: false,
      message: `slug inválido: "${entry.slug}"`,
      fix_hint: 'slug deve ser kebab-case, sem espaços (ex.: sync-done-so-aceita-pr)',
    };
  }
  if (!VALID_SEV.has(entry.sev)) {
    return {
      ok: false,
      message: `severidade inválida: "${entry.sev}"`,
      fix_hint: `--sev deve ser: ${[...VALID_SEV].join(' | ')}`,
    };
  }
  // origem é OPCIONAL (entradas antigas não a têm) — só valida quando informada.
  if (entry.origem && !VALID_ORIGEM.has(entry.origem)) {
    return {
      ok: false,
      message: `origem inválida: "${entry.origem}"`,
      fix_hint: `--origem deve ser: ${[...VALID_ORIGEM].join(' | ')}`,
    };
  }
  return { ok: true };
}

/**
 * Renderiza o bloco canônico de uma FlawEntry (sem newline líder). Puro.
 * @param {FlawEntry} entry
 * @returns {string}
 */
export function renderFlawEntry(entry) {
  const origemLine = entry.origem ? `- Origem: ${entry.origem}\n` : '';
  return (
    `### [${entry.sev}] ${entry.slug} ${EMDASH} ${entry.titulo}\n` +
    origemLine +
    `- Onde: ${entry.onde}\n` +
    `- Sintoma: ${entry.sintoma}\n` +
    `- Fix: ${entry.fix}\n` +
    `- Casa: ${entry.casa}\n` +
    `- Verificado: ${entry.verificado}\n`
  );
}

/** Separador que garante ≥1 linha em branco antes do próximo bloco (estilo do inventário). */
function blankLineSep(text) {
  if (!text) return '';
  if (text.endsWith('\n\n')) return '';
  if (text.endsWith('\n')) return '\n';
  return '\n\n';
}

/** True se `verificado` começa com "sim" — case/acento-insensível (NFD, como milestoneSlug). */
function isVerificadoSim(verificado) {
  return String(verificado ?? '')
    .trim()
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .startsWith('sim');
}

/**
 * Insere `block` no conteúdo de `falhas.md` respeitando as seções (#495). Puro.
 *
 * - entrada ABERTA (`verificado` não começa com "sim"): fim da seção
 *   `## Abertos`, imediatamente antes do heading `## Resolvidos` — senão a
 *   entrada aberta cai fisicamente dentro de Resolvidos. Se não há heading
 *   `## Abertos`, insere antes de `## Resolvidos` do mesmo jeito (não cria a
 *   seção; só evita o corpo de Resolvidos — decisão registrada aqui).
 * - entrada VERIFICADA (`sim…`): append no EOF (comportamento histórico).
 * - sem heading `## Resolvidos` (arquivo legado): append no EOF p/ ambos.
 *
 * Garante linha em branco antes do bloco e antes do heading `## Resolvidos`,
 * sem alterar mais nada do conteúdo.
 * @param {string} content  Conteúdo atual do arquivo
 * @param {string} block    Bloco renderizado (renderFlawEntry)
 * @param {string} verificado  Valor `verificado` da entrada nova
 * @returns {string} Novo conteúdo completo
 */
export function insertFlawBlock(content, block, verificado) {
  const text = content ?? '';
  const blk = block ?? '';
  if (!blk) return text;
  const appendEof = () => text + blankLineSep(text) + blk;
  if (isVerificadoSim(verificado)) return appendEof();
  const heading = /^##[ \t]+Resolvidos\b[^\n\r]*$/m.exec(text);
  if (!heading) return appendEof();
  const before = text.slice(0, heading.index);
  const fromHeading = text.slice(heading.index);
  return before + blankLineSep(before) + blk + blankLineSep(blk) + fromHeading;
}

/** Normaliza a severidade (P0/P1/P2 case-insensitive → maiúsculo; surface → lower). */
function normalizeSev(raw) {
  const s = flagStr(raw);
  if (!s) return 'P2';
  if (/^p[012]$/i.test(s)) return s.toUpperCase();
  if (/^surface$/i.test(s)) return 'surface';
  return s; // deixa validateFlaw reprovar valores fora do conjunto
}

/** Normaliza origem (lowercase) — SEM default forçado; ausente fica '' (opcional). */
function normalizeOrigem(raw) {
  const s = flagStr(raw);
  return s ? s.toLowerCase() : '';
}

/** Monta a FlawEntry a partir das flags (aceita apelidos pt-BR e EN). */
export function entryFromFlags(flags = {}) {
  const pick = (...keys) => {
    for (const k of keys) {
      const v = flagStr(flags[k]);
      if (v) return v;
    }
    return '';
  };
  return {
    sev:        normalizeSev(flags.sev ?? flags.severity),
    slug:       pick('slug'),
    titulo:     pick('titulo', 'title'),
    onde:       pick('onde', 'where'),
    sintoma:    pick('sintoma', 'symptom'),
    fix:        pick('fix'),
    casa:       pick('casa', 'home'),
    origem:     normalizeOrigem(flags.origem ?? flags.origin),
    verificado: pick('verificado', 'verified') || 'não',
  };
}

// ── plugin ──────────────────────────────────────────────────────────────────────

export default {
  name: 'tools-make-flaw',
  description: 'Registra uma falha estruturada em .senescal/falhas.md (dedup por slug, idempotente)',
  when: ['manual'],
  supports_dry_run: true,
  usage: [
    'senescal tools make flaw --slug s --titulo "t" --onde a.mjs:12 --sintoma "s" --fix "f" --casa "#180"',
    'senescal tools make flaw --slug s ... --sev P0 --verificado "sim · verificador 2026-07-19"',
    'senescal tools make flaw --slug s ... --origem handoff-humano   # IA pediu pro humano rodar via ! — bypassa o lock hook, registre na hora',
    'senescal tools make flaw --slug s ... --origem cru-direto        # agente rodou git/gh cru via Bash (já visto em git-gh-cru.log)',
    'senescal tools make flaw --slug s ... --origem resultado-errado  # comando senescal existente devolveu resultado incorreto',
    'senescal tools make flaw --slug s ... --force   # reescreve mesmo se o slug já existe',
    'senescal tools make flaw --slug s ... --dry-run # imprime o bloco sem gravar',
    'senescal tools make flaw --slug s ... --sev P0 --open-issue  # cria issue GitHub automática (só P0/P1)',
  ],

  async run(ctx) {
    const { paths, args } = ctx;
    const flags = args.flags ?? {};
    const dryRun = args.dryRun === true;
    const force = flags.force === true;

    const entry = entryFromFlags(flags);

    const valid = validateFlaw(entry);
    if (!valid.ok) return valid;

    const file = join(paths.root, '.senescal', 'falhas.md');
    const rel = relative(paths.root, file).split('\\').join('/');

    // Preview (fora do lock): só usado pra compor a mensagem de dry-run e o
    // sufixo informativo — nunca decide o caminho REAL (esse relê dentro do
    // lock, ver abaixo, pra fechar o TOCTOU entre dedup-check e append).
    const previewExisting = existsSync(file) ? readFileSync(file, 'utf8') : '';
    const previewDuplicate = hasFlawSlug(previewExisting, entry.slug);
    const previewIsNewFile = previewExisting.length === 0;
    const block = renderFlawEntry(entry);

    if (dryRun) {
      const openIssueDry = flags['open-issue'] === true && OPEN_ISSUE_SEVS.has(entry.sev)
        ? [`[dry-run] abriria issue automática (sev ${entry.sev})`]
        : [];
      return {
        ok: true,
        result: 'dry-run',
        message: `dry-run: registraria [${entry.sev}] ${entry.slug}${previewDuplicate ? ' (--force sobre existente)' : ''}`,
        details: [
          rel,
          ...(previewIsNewFile ? ['(arquivo novo — header canônico será escrito antes da 1ª entrada)'] : []),
          ...block.trimEnd().split('\n'),
          ...openIssueDry,
        ],
      };
    }

    let fileResult;
    try {
      fileResult = withFileLock(file, () => {
        const existing = existsSync(file) ? readFileSync(file, 'utf8') : '';
        const duplicate = hasFlawSlug(existing, entry.slug); // relido dentro do lock (TOCTOU-safe)

        if (duplicate && !force) {
          return {
            ok: true,
            result: 'skipped',
            message: `já existe: ${entry.slug}`,
            details: [`${rel} já contém o slug "${entry.slug}" — use --force para reescrever`],
          };
        }

        const isNewFile = existing.length === 0;

        mkdirSync(dirname(file), { recursive: true });
        if (isNewFile) {
          // Header canônico só na 1ª escrita (bootstrap) — nunca reescrito depois.
          appendFileSync(file, DEFAULT_HEADER + '\n' + block, 'utf8');
        } else {
          // Inserção por seção (#495) ainda dentro do lock: reler→dedup→gravar
          // é atômico vs outros escritores (TOCTOU-safe, como o append anterior).
          // --force sobre duplicado segue a mesma regra, pelo `verificado` novo.
          writeFileSync(file, insertFlawBlock(existing, block, entry.verificado), 'utf8');
        }

        return {
          ok: true,
          result: force && duplicate ? 'forced' : 'appended',
          message: `falha registrada: ${entry.slug}`,
          details: [rel, `[${entry.sev}] ${entry.slug} ${EMDASH} ${entry.titulo}`],
        };
      });
    } catch (err) {
      return {
        ok: false,
        message: `Falha ao gravar em ${rel}: ${err.message}`,
        fix_hint: 'Confira permissões/existência de .senescal/ na raiz do projeto.',
      };
    }

    // ─── --open-issue: cria issue automática DEPOIS do file-lock ──────────────
    // (I/O de rede não deve segurar o lock local; dedup de slug já garante que
    // slug existente retorna 'skipped' acima e nunca chega aqui.)
    if (flags['open-issue'] === true && OPEN_ISSUE_SEVS.has(entry.sev) && fileResult.result !== 'skipped') {
      let issueNote;
      try {
        const iCfg = issuesConfig(ctx);
        const label = iCfg.labels.error; // P0/P1 mapeiam pra severidade "error"
        const created = _createIssue({
          title: entry.titulo,
          body: `${renderFlawEntry(entry)}\n\n_Aberta automaticamente por \`tools make flaw --open-issue\` (severidade ${entry.sev})._`,
          labels: label ? [label] : [],
          cwd: paths.root,
        });
        issueNote = `Issue criada: #${created.number} (${created.url})`;
      } catch (err) {
        issueNote = `AVISO: falha ao abrir issue automática: ${err.message}`;
      }
      if (issueNote) fileResult.details.push(issueNote);
    }

    return fileResult;
  },
};
