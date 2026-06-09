/**
 * Prova do seed NÃO-destrutivo da VITRINE (room_types) — Risco R1 / R-B2.1..R-B2.3.
 *
 * Garante que, depois de o dono editar preço/capacidade pelo painel, rodar o seed
 * SEM `--force` PRESERVA o valor do dono (o seed só decide 'preserve' e nem toca no PB).
 * E que COM `--force` o seed reseta pros defaults do código (comportamento documentado).
 *
 * Padrão espelha scripts/rooms-seed-merge.ts (função pura extraída) + verify-rooms-merge.ts.
 *
 * Como rodar (a config do vitest em app/ só varre app/src — aponte direto pra cá):
 *   npx tsx scripts/__tests__/seed-room-types.test.ts              # standalone (tsx)
 *   pnpm -C app exec vitest run ../scripts/__tests__/seed-room-types.test.ts
 */
import { decideSeedAction, type SeedAction } from '../seed-room-types';
import { ROOM_TYPES, roomTypeToPayload } from '../../app/src/data/room-types';

// ── Harness mínimo: usa vitest se disponível, senão cai pra um runner standalone (tsx) ──
type TestFn = () => void;
const cases: Array<{ name: string; fn: TestFn }> = [];
// `describe`/`it`/`expect` globais existem quando rodado pelo vitest (globals:true).
const g = globalThis as unknown as {
  it?: (name: string, fn: TestFn) => void;
  describe?: (name: string, fn: () => void) => void;
  expect?: (v: unknown) => { toBe: (e: unknown) => void; toEqual: (e: unknown) => void };
};
const underVitest = typeof g.it === 'function' && typeof g.expect === 'function';

const it = underVitest ? g.it! : (name: string, fn: TestFn) => cases.push({ name, fn });
const describe = underVitest ? g.describe! : (_n: string, fn: () => void) => fn();

function expect(v: unknown) {
  if (underVitest) return g.expect!(v);
  return {
    toBe(e: unknown) {
      if (v !== e) throw new Error(`esperava ${JSON.stringify(e)}, recebeu ${JSON.stringify(v)}`);
    },
    toEqual(e: unknown) {
      if (JSON.stringify(v) !== JSON.stringify(e)) {
        throw new Error(`esperava ${JSON.stringify(e)}, recebeu ${JSON.stringify(v)}`);
      }
    },
  };
}

/**
 * Simula o que o `main()` do seed faz com um tipo, dada a decisão de `decideSeedAction`.
 * 'preserve' devolve o registro do PB intacto; 'reset' devolve os defaults do código;
 * 'create' devolve os defaults do código (registro novo). Espelha o loop de produção.
 */
function applySeed(
  codePayload: ReturnType<typeof roomTypeToPayload>,
  pbRecord: ReturnType<typeof roomTypeToPayload> | null,
  force: boolean,
): { action: SeedAction; result: ReturnType<typeof roomTypeToPayload> } {
  const action = decideSeedAction(Boolean(pbRecord), force);
  if (action === 'preserve') return { action, result: pbRecord! };
  return { action, result: codePayload };
}

describe('seed-room-types — preservação não-destrutiva (R-B2)', () => {
  const codePayload = roomTypeToPayload(ROOM_TYPES.find((r) => r.slug === 'suite')!);

  // Registro no PB DEPOIS de o Gui editar preço/capacidade pelo painel (T-B1).
  const ownerEdited = structuredClone(codePayload);
  ownerEdited.price_low = 999;
  ownerEdited.price_high = 1999;
  ownerEdited.max_guests = 4;
  ownerEdited.metadata_json = {
    ...ownerEdited.metadata_json,
    priceLow: 999,
    priceHigh: 1999,
    maxGuests: 4,
  };

  it('decideSeedAction: existe + sem --force → preserve', () => {
    expect(decideSeedAction(true, false)).toBe('preserve');
  });

  it('decideSeedAction: existe + --force → reset', () => {
    expect(decideSeedAction(true, true)).toBe('reset');
  });

  it('decideSeedAction: não existe → create (com ou sem --force)', () => {
    expect(decideSeedAction(false, false)).toBe('create');
    expect(decideSeedAction(false, true)).toBe('create');
  });

  it('R-B2.1: editar preço/capacidade + seed SEM --force PRESERVA o valor do dono', () => {
    const { action, result } = applySeed(codePayload, ownerEdited, false);
    expect(action).toBe('preserve');
    // colunas PB preservadas
    expect(result.price_low).toBe(999);
    expect(result.price_high).toBe(1999);
    expect(result.max_guests).toBe(4);
    // metadata_json preservado em espelho
    expect(result.metadata_json.priceLow).toBe(999);
    expect(result.metadata_json.priceHigh).toBe(1999);
    expect(result.metadata_json.maxGuests).toBe(4);
    // NÃO reverteu pros defaults do código
    expect(result.price_low).toEqual(ownerEdited.price_low);
  });

  it('R-B2.2: seed COM --force RESETA preço/capacidade pros defaults do código', () => {
    const { action, result } = applySeed(codePayload, ownerEdited, true);
    expect(action).toBe('reset');
    expect(result.price_low).toBe(codePayload.price_low);
    expect(result.price_high).toBe(codePayload.price_high);
    expect(result.max_guests).toBe(codePayload.max_guests);
  });
});

// ── Runner standalone (quando executado via `npx tsx`, fora do vitest) ──
if (!underVitest) {
  let pass = 0;
  let fail = 0;
  for (const c of cases) {
    try {
      c.fn();
      pass++;
      console.log(`  ✓ ${c.name}`);
    } catch (err) {
      fail++;
      console.log(`  ✗ ${c.name}  <-- FALHOU: ${(err as Error).message}`);
    }
  }
  console.log(`\n📊 ${pass} passaram · ${fail} falharam`);
  if (fail > 0) process.exit(1);
  console.log('✅ Seed da vitrine preserva edições do dono (sem --force).\n');
}
