/**
 * Merge não-destrutivo do seed de quartos (Fase 0 do painel admin).
 * Ver docs/especificacoes/rooms-admin/prd.md §2 (Fonte da Verdade).
 *
 * Regra: o código (.ts) é a base; o PocketBase manda nos campos que o DONO
 * edita pelo painel. Rodar o seed NÃO pode apagar o trabalho do dono.
 *
 * Extraído pra um módulo próprio pra ser testável isoladamente
 * (ver scripts/__tests__/rooms-seed-merge.test.ts).
 */

import type { RoomPocketBasePayload, Room, RoomSpecialPeriod } from '../app/src/data/rooms/types';

/** Registro existente no PB (colunas tipadas + id). */
export type ExistingRecord = RoomPocketBasePayload & { id: string };

/** Colunas que o dono edita pelo painel — o seed PRESERVA o valor que está no PB. */
export const OWNER_EDITABLE_COLUMNS = [
  'name_pt',
  'display_order',
  'active',
  'base_price_cents',
] as const;

/**
 * Parte do payload gerado pelo código (.ts) e regrava por cima APENAS o que o dono
 * editou pelo painel (e que está salvo no PB). Assim, rodar o seed não apaga o trabalho dele.
 */
export function mergePreservingOwnerEdits(
  codePayload: RoomPocketBasePayload,
  existing: ExistingRecord,
): RoomPocketBasePayload {
  const merged: RoomPocketBasePayload = { ...codePayload };

  // 1) Colunas editáveis → mantém o valor do PB (se houver)
  const mergedAsRecord = merged as Record<string, unknown>;
  const existingAsRecord = existing as unknown as Record<string, unknown>;
  for (const col of OWNER_EDITABLE_COLUMNS) {
    const pbValue = existingAsRecord[col];
    if (pbValue !== undefined && pbValue !== null) mergedAsRecord[col] = pbValue;
  }

  // 2) metadata_json: começa do código e regrava os campos do dono por cima
  const codeMeta = codePayload.metadata_json;
  const pbMeta = (existing.metadata_json ?? {}) as Partial<Room>;
  const codePeriods: RoomSpecialPeriod[] = codeMeta.pricing?.specialPeriods ?? [];
  const ownerPeriods: RoomSpecialPeriod[] = (pbMeta.pricing?.specialPeriods ?? []).filter(
    (p) => p.source === 'owner',
  );

  merged.metadata_json = {
    ...codeMeta,
    status: merged.active ? 'active' : (pbMeta.status ?? codeMeta.status),
    displayOrder: merged.display_order,
    // conteúdo textual (pt-BR + traduções en/es) é do dono uma vez salvo no PB
    i18n: pbMeta.i18n ?? codeMeta.i18n,
    media: {
      ...codeMeta.media,
      video: pbMeta.media?.video ?? codeMeta.media?.video ?? null,
      // hero (capa) e gallery são editados pelo painel (upload de imagens via R2):
      // o PB manda quando o dono já enviou fotos — o seed NUNCA apaga o que ele subiu.
      // (`??` preserva inclusive uma galeria esvaziada de propósito pelo dono.)
      hero: pbMeta.media?.hero ?? codeMeta.media.hero,
      gallery: pbMeta.media?.gallery ?? codeMeta.media.gallery,
    },
    pricing: {
      ...codeMeta.pricing,
      // base (rates.low.amount) espelha a coluna base_price_cents preservada
      rates: {
        ...codeMeta.pricing.rates,
        low: { ...codeMeta.pricing.rates.low, amount: merged.base_price_cents },
      },
      // períodos do código (source 'seed') + bloqueios/preços criados no painel (source 'owner')
      specialPeriods: [...codePeriods, ...ownerPeriods],
    },
  };

  return merged;
}

/** Conta quantos períodos de origem 'owner' existem num registro do PB. */
export function countOwnerPeriods(existing: ExistingRecord): number {
  return (existing.metadata_json?.pricing?.specialPeriods ?? []).filter((p) => p.source === 'owner')
    .length;
}
