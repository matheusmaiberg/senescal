/**
 * Prova da Fase 0 (painel admin de quartos): o merge não-destrutivo do seed
 * preserva o que o dono editou no painel e mantém o código como fonte da
 * verdade dos campos estruturais.
 *
 * Rodar manualmente:  npx tsx scripts/verify-rooms-merge.ts
 * (Não é um teste do vitest — é um verificador standalone, pra rodar sem
 *  depender do runner que vive em app/.)
 *
 * Ver: docs/especificacoes/rooms-admin/prd.md §2 e docs/arquitetura/rooms/SEED-RUNBOOK.md
 */
import { ROOMS, toPocketBasePayload } from '../app/src/data/rooms/index';
import { mergePreservingOwnerEdits, countOwnerPeriods, type ExistingRecord } from './rooms-seed-merge';

let pass = 0;
let fail = 0;
function check(label: string, cond: boolean) {
  if (cond) { pass++; console.log(`  ✓ ${label}`); }
  else { fail++; console.log(`  ✗ ${label}  <-- FALHOU`); }
}

// 1) Payload "do código" (fresco do .ts)
const codePayload = toPocketBasePayload(ROOMS[0]);
const codePeriodsCount = codePayload.metadata_json.pricing.specialPeriods.length;

// 2) Simula o registro no PB DEPOIS de o Gui editar pelo painel
const existing: ExistingRecord = structuredClone(codePayload) as ExistingRecord;
existing.id = 'rec_fake_123';
existing.name_pt = 'NOME EDITADO PELO GUI';
existing.display_order = 99;
existing.active = false;
existing.base_price_cents = 12345;
existing.metadata_json.status = 'draft';
existing.metadata_json.i18n['pt-BR'].name = 'NOME EDITADO PELO GUI';
existing.metadata_json.media.video = 'https://www.youtube-nocookie.com/embed/ABC123';
existing.metadata_json.pricing.specialPeriods = [
  // bloqueio criado pelo dono → deve SOBREVIVER
  { id: 'owner-bloqueio-1', label: { 'pt-BR': 'Manutenção' }, dateRange: { start: '2026-08-10', end: '2026-08-12' }, amount: null, available: false, priority: 999, visible: false, source: 'owner' },
  // período 'seed' velho que sobrou no PB → NÃO deve sobreviver (código manda nos 'seed')
  { id: 'stale-seed-period', label: { 'pt-BR': 'Velho' }, dateRange: { start: '2026-01-01', end: '2026-01-02' }, amount: 100, priority: 10, visible: true, source: 'seed' },
];

// 3) Merge
const merged = mergePreservingOwnerEdits(codePayload, existing);
const periods = merged.metadata_json.pricing.specialPeriods;

console.log('\n🔬 Campos do dono PRESERVADOS:');
check('name_pt preservado', merged.name_pt === 'NOME EDITADO PELO GUI');
check('display_order preservado', merged.display_order === 99);
check('active preservado (false)', merged.active === false);
check('base_price_cents preservado', merged.base_price_cents === 12345);
check('media.video preservado', merged.metadata_json.media.video === 'https://www.youtube-nocookie.com/embed/ABC123');
check('i18n pt-BR.name preservado', merged.metadata_json.i18n['pt-BR'].name === 'NOME EDITADO PELO GUI');

console.log('\n🔬 Espelhamento coluna ↔ metadata:');
check('metadata.displayOrder espelha coluna', merged.metadata_json.displayOrder === 99);
check('metadata.status reflete active=false', merged.metadata_json.status === 'draft');
check('rates.low.amount espelha base_price_cents', merged.metadata_json.pricing.rates.low.amount === 12345);

console.log('\n🔬 specialPeriods (código + dono):');
check('bloqueio do dono SOBREVIVEU', periods.some((p) => p.id === 'owner-bloqueio-1'));
check("período 'seed' velho do PB foi DESCARTADO", !periods.some((p) => p.id === 'stale-seed-period'));
check('períodos do código mantidos', periods.filter((p) => p.source !== 'owner').length === codePeriodsCount);
check('countOwnerPeriods(existing) === 1', countOwnerPeriods(existing) === 1);

console.log('\n🔬 Código continua mandando no estrutural:');
check('amenities vêm do código (não do PB)', merged.metadata_json.amenities === codePayload.metadata_json.amenities);
check('seo vem do código', merged.metadata_json.seo === codePayload.metadata_json.seo);

console.log(`\n📊 ${pass} passaram · ${fail} falharam`);
if (fail > 0) process.exit(1);
console.log('✅ Merge não-destrutivo provado.\n');
