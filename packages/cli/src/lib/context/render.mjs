/**
 * lib/context/render.mjs — renderForRole: ContextPacket → markdown escopado por papel (CTX-010).
 *
 * Transforma um ContextPacket em texto markdown injetável, recortado por papel
 * (ex.: pr-reviewer NÃO recebe o journal inteiro). O CONJUNTO de papéis deriva
 * do registry canônico `actors` (ACTORS/resolveActors() do chamador) — este
 * módulo NUNCA importa github/lib/actors.mjs (invariante de camada CTX-017;
 * mesmo padrão de injeção de packet.mjs `source.actorRole`, ver packet.mjs:54-55).
 * `personas` é apenas override OPCIONAL de identidade: afeta só o label do
 * cabeçalho, nunca o conjunto de papéis válidos.
 *
 * Camada lib/context/ — PURO: sem rede, sem fs, sem import de github/lib/*.
 * Imports de src/ permitidos: '../personas.mjs' (estilo relativo de
 * pointers.mjs:18-19, não o alias #lib/*) e, desde TG-03, '../roles.mjs'
 * (também lib/, não github/lib/ — CTX-017 preservado).
 *
 * Camada 0: sem dependências internas além de personas.mjs e roles.mjs
 * (importável sem config carregado — actors/personas concretos vêm sempre
 * injetados via deps; `resolveRoles()` sem `cfg` não lê config).
 */

import { PERSONAS_DEFAULT, renderPersonaLabel } from '../personas.mjs';
import { resolveRoles, projectComplete } from '../roles.mjs';

/**
 * Recorte por papel (CTX-010). As CHAVES são os mesmos papéis canônicos de
 * ACTORS — isto NÃO é um enum paralelo: a validação de papel é feita SEMPRE
 * contra o registry `actors` injetado; este mapa descreve apenas o RECORTE,
 * e papel custom (override journal.actors) sem entrada aqui cai em DEFAULT_VIEW.
 *
 * `order`: seções incluídas, na ordem de render (seção fora da lista é OMITIDA).
 * `tail`: por seção, manter só os K itens MAIS RECENTES (slice(-k));
 *         seção ausente do mapa = sem corte.
 *
 * Racional (por que cada view é assim):
 *   - spec-planner:  tudo, sem corte — re-especifica; precisa do histórico completo.
 *   - implementor:   body+spec+último review (reviews:1)+journal recente (journal:5)
 *                    — briefing enxuto: o feedback a endereçar é o do último ciclo.
 *   - pr-reviewer:   body+spec+TODOS os reviews (CTX-015: re-review lê rodadas
 *                    anteriores)+journal só as últimas 3 — reviewer julga o
 *                    diff, não a novela do processo (journal inteiro é o corte
 *                    central desta issue).
 *   - orquestrador:  journal completo+reviews+body, SEM spec — despacha por
 *                    estado do pipeline, não implementa.
 *   - humano:        tudo, sem corte — também é a DEFAULT_VIEW de papéis custom.
 *
 * TG-03 (docs/especificacoes/personas-registry): `ROLE_VIEWS` é uma PROJEÇÃO
 * do registro unificado `lib/roles.mjs` (`resolveRoles()`/`projectComplete()`)
 * sobre o campo `view`, mantendo só os papéis onde `view` está PRESENTE no
 * RoleSpec — mesmos 5 papéis do frozen object pré-refactor
 * (test-author/quality-gate não têm `view`, caem em DEFAULT_VIEW no render).
 * O predicado de "projeção completa" vive em `roles.mjs` (`projectComplete`)
 * — fonte única, não reimplementado aqui.
 */
function buildRoleViews() {
  const complete = projectComplete(resolveRoles(), ['view']);
  const out = {};
  for (const [role, picked] of Object.entries(complete)) {
    out[role] = picked.view;
  }
  return Object.freeze(out);
}

export const ROLE_VIEWS = buildRoleViews();

/** View de papel sem recorte próprio (papéis custom de journal.actors): tudo. */
export const DEFAULT_VIEW = ROLE_VIEWS.humano;

/**
 * Renderiza o ContextPacket como texto markdown injetável, escopado ao papel
 * (CTX-010). Determinístico: mesmo (packet, role, deps) → mesma string.
 *
 * O conjunto de papéis vem do registry `actors` INJETADO (ACTORS/resolveActors()
 * do chamador) — este módulo nunca importa github/lib/* (CTX-017; mesmo padrão
 * de injeção de packet.mjs `source.actorRole`). `personas` é override OPCIONAL
 * de identidade: afeta só o label do cabeçalho, nunca o conjunto de papéis.
 *
 * @param {Readonly<import('./packet.mjs').ContextPacket>} packet — de makeContextPacket()/readContext()
 * @param {string} role — chave do registry `actors` injetado
 * @param {{ actors: Readonly<Record<string, string|null>>,
 *           personas?: Readonly<Record<string, object>> }} deps
 *   — `actors` OBRIGATÓRIO (papel→modelo; modelo null = humano);
 *     `personas` default PERSONAS_DEFAULT ({}).
 * @returns {string} markdown injetável (termina com exatamente um '\n')
 * @throws {Error} se `actors` ausente/vazio, `role` fora de `actors`,
 *                 ou `packet` sem `ref`/`sections`
 */
export function renderForRole(packet, role, { actors, personas = PERSONAS_DEFAULT } = {}) {
  if (actors == null || typeof actors !== 'object' || Object.keys(actors).length === 0) {
    throw new Error(
      'renderForRole: registry `actors` (papel→modelo) é obrigatório — injete ACTORS/resolveActors() do chamador; CTX-017 proíbe importar github/lib/* aqui',
    );
  }
  // Espelha renderActor (github/lib/actors.mjs:44-49) — sem importar através
  // da fronteira de camada (CTX-017); o registry é o mesmo, só chega injetado.
  if (!Object.prototype.hasOwnProperty.call(actors, role)) {
    throw new Error(`Papel desconhecido: "${role}". Papéis válidos: ${Object.keys(actors).join(', ')}`);
  }
  if (!packet?.ref || !Array.isArray(packet.sections)) {
    throw new Error('renderForRole: packet inválido — use makeContextPacket()/readContext() (ref e sections obrigatórios)');
  }

  // Papel custom (override journal.actors) validado acima cai aqui sem erro.
  const view = ROLE_VIEWS[role] ?? DEFAULT_VIEW;

  // Precedente de duplicação-com-nota de context-read.mjs:92-94 (REVIEW_HEADER_RE):
  // este label espelha renderActor() por UMA expressão, sem importar através
  // da fronteira de camada (CTX-017).
  const label = renderPersonaLabel(role, personas)
    ?? (actors[role] == null ? role : `${role} · ${actors[role]}`);

  const headerLines = [
    `## Contexto — ${packet.ref} — ${label}`,
    `> papel: ${role} · gerado: ${packet.generatedAt}`,
  ];
  // Sinal CTX-016: só quando a view expõe reviews e há verdicts a mostrar.
  if (view.order.includes('reviews') && packet.verdicts.length > 0) {
    headerLines.push(
      `> verdicts: ${packet.verdicts.map((v) => `c${v.cycle} ${v.verdict}`).join(' · ')}`,
    );
  }

  const blocks = [headerLines.join('\n')];

  for (const name of view.order) {
    const s = packet.sections.find((x) => x.name === name);
    if (!s) continue; // packet não tem essa seção — renderiza só o que o packet tem.

    const k = view.tail[name];
    const shown = Number.isInteger(k) && k > 0 ? s.items.slice(-k) : [...s.items];

    // A completude NUNCA é omitida nem "melhorada" no render (CTX-004).
    let heading = `### ${name} [${s.completeness}]`;
    if (shown.length < s.items.length) {
      heading += ` (últimas ${shown.length} de ${s.items.length})`;
    }

    const lines = [heading];
    if (shown.length === 0) {
      lines.push('_sem itens_');
    } else {
      for (const item of shown) {
        // Sufixos, nesta ordem: stale (TG-05) antes de não-verificado (CTX-003).
        let suffix = '';
        if (item.stale === true) suffix += ' ⚠ stale';
        if (item.verified === false) suffix += ' _(não verificado)_';

        if (item.value.includes('\n')) {
          // Valor cru sem bullet (ex.: body inteiro); sufixos (se houver) em
          // linha própria logo após.
          lines.push(item.value);
          if (suffix) lines.push(`>${suffix}`);
        } else {
          lines.push(`- ${item.value}${suffix}`);
        }
      }
    }
    blocks.push(lines.join('\n'));
  }

  return `${blocks.join('\n\n')}\n`;
}
