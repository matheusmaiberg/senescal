/**
 * Seed da VITRINE de quartos (3 tipos) no PocketBase — collection `room_types`.
 *
 * Processo adequado de sincronização código → PB: empurra os defaults UMA vez
 * pra o Gui ter o que editar no painel. NÃO cria no read; é um passo explícito.
 *
 * Uso:
 *   npx tsx scripts/seed-room-types.ts --dry-run   # mostra o que faria
 *   npx tsx scripts/seed-room-types.ts             # cria os que faltam (idempotente)
 *   npx tsx scripts/seed-room-types.ts --force     # RESETA os 3 pros defaults do código
 *
 * Merge não-destrutivo: se o tipo já existe no PB, NÃO sobrescreve (preserva o
 * que o dono editou — inclusive price_low/price_high/max_guests). Só cria os que
 * faltam. `--force` ignora isso e RESETA tudo, INCLUSIVE preço e capacidade, pros
 * defaults do código — use com cuidado (apaga as edições do dono no painel).
 *
 * Env (.env.local na raiz): PB_URL + PB_SERVICE_BFF_TOKEN
 * Pré-requisito: a collection `room_types` precisa existir (ver
 *   scripts/create-rooms-admin-collections.ts).
 */

import { readFile } from 'fs/promises';
import path from 'path';
import { fileURLToPath } from 'url';
import { ROOM_TYPES, roomTypeToPayload } from '../app/src/data/room-types';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PROJECT_ROOT = path.join(__dirname, '..');

/**
 * Decisão (pura, testável) do que o seed faz com um tipo, dada a existência no PB
 * e o flag `--force`. Espelha o merge não-destrutivo da vitrine:
 *  - `create`   → não existe ainda; grava os defaults do código.
 *  - `preserve` → já existe e SEM `--force`; NÃO sobrescreve (preserva preço/capacidade
 *                 e tudo mais que o dono editou no painel — Risco R1 / R-B2.1).
 *  - `reset`    → já existe e COM `--force`; reseta tudo pros defaults do código,
 *                 inclusive preço e capacidade (R-B2.2).
 *
 * Extraída pra um módulo testável (mesma filosofia de scripts/rooms-seed-merge.ts).
 */
export type SeedAction = 'create' | 'preserve' | 'reset';

export function decideSeedAction(exists: boolean, force: boolean): SeedAction {
  if (!exists) return 'create';
  return force ? 'reset' : 'preserve';
}

async function loadEnv(): Promise<Record<string, string>> {
  try {
    const content = await readFile(path.join(PROJECT_ROOT, '.env.local'), 'utf-8');
    const env: Record<string, string> = {};
    for (const line of content.split('\n')) {
      const t = line.trim();
      if (!t || t.startsWith('#')) continue;
      const eq = t.indexOf('=');
      if (eq === -1) continue;
      env[t.slice(0, eq).trim()] = t.slice(eq + 1).trim().replace(/^["']|["']$/g, '');
    }
    return env;
  } catch {
    return {};
  }
}

/** Token de escrita: aceita token de serviço OU login de superuser (e-mail/senha). */
async function resolveToken(pbUrl: string, env: Record<string, string>): Promise<string> {
  const direct = String(
    env.PB_SERVICE_BFF_TOKEN || env.PB_ADMIN_TOKEN || env.PB_SUPERUSER_TOKEN || '',
  ).trim();
  if (direct && !direct.startsWith('COLE_')) return direct;
  const identity = String(env.PB_SUPERUSER_EMAIL || '').trim();
  const password = String(env.PB_SUPERUSER_PASSWORD || '').trim();
  if (identity && password && !password.startsWith('COLE_')) {
    const res = await fetch(`${pbUrl}/api/collections/_superusers/auth-with-password`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ identity, password }),
    });
    if (!res.ok) throw new Error(`Login de superuser falhou (${res.status}). ${await res.text()}`);
    console.log('🔑 Login de superuser OK');
    return ((await res.json()) as { token: string }).token;
  }
  return '';
}

async function main() {
  const DRY_RUN = process.argv.includes('--dry-run');
  const FORCE = process.argv.includes('--force');
  const env = { ...(await loadEnv()), ...process.env };
  const PB_URL = String(env.PB_URL || env.VITE_PB_URL || '').trim().replace(/\/$/, '');

  if (!PB_URL) {
    console.error('❌ PB_URL não definida. Crie .env.local na raiz com PB_URL=...');
    process.exit(1);
  }
  const PB_TOKEN = DRY_RUN ? '' : await resolveToken(PB_URL, env);
  if (!PB_TOKEN && !DRY_RUN) {
    console.error('❌ Sem credenciais. Em .env.local: PB_SERVICE_BFF_TOKEN OU PB_SUPERUSER_EMAIL+PB_SUPERUSER_PASSWORD.');
    process.exit(1);
  }

  console.log(`\n🏷️  Seed da vitrine (room_types)${DRY_RUN ? ' (DRY RUN)' : ''}`);
  console.log(`📍 PB: ${PB_URL}`);
  console.log(`📦 ${ROOM_TYPES.length} tipos: ${ROOM_TYPES.map((r) => r.slug).join(', ')}\n`);

  const payloads = ROOM_TYPES.map(roomTypeToPayload);

  if (DRY_RUN) {
    for (const p of payloads) {
      console.log(`  ✓ ${p.slug.padEnd(8)} "${p.label_pt}"  ordem=${p.display_order}  R$${p.price_low}/${p.price_high}  vídeo=${p.video_id || '—'}`);
    }
    console.log('\n✓ Dry-run completo. Pra executar: npx tsx scripts/seed-room-types.ts\n');
    return;
  }

  let created = 0, kept = 0, reset = 0, errored = 0;
  for (const payload of payloads) {
    try {
      const findUrl = `${PB_URL}/api/collections/room_types/records?filter=${encodeURIComponent(`slug="${payload.slug}"`)}&perPage=1`;
      const findRes = await fetch(findUrl, { headers: { Authorization: `Bearer ${PB_TOKEN}` } });
      if (!findRes.ok) throw new Error(`Find ${payload.slug}: ${findRes.status} ${await findRes.text()}`);
      const existing = ((await findRes.json()) as { items: Array<{ id: string }> }).items?.[0];
      const decision = decideSeedAction(Boolean(existing), FORCE);

      if (decision === 'preserve') {
        kept++;
        console.log(`  = ${payload.slug.padEnd(8)} já existe — preservado (não sobrescreve preço/capacidade nem nada editado pelo dono)`);
        continue;
      }

      if (decision === 'reset' && existing) {
        const res = await fetch(`${PB_URL}/api/collections/room_types/records/${existing.id}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${PB_TOKEN}` },
          body: JSON.stringify(payload),
        });
        if (!res.ok) throw new Error(`PATCH ${payload.slug}: ${res.status} ${await res.text()}`);
        reset++;
        console.log(
          `  ↻ ${payload.slug.padEnd(8)} RESETADO pros defaults (--force) ` +
            `— ⚠️ RESETA preços/capacidade do dono: ` +
            `R$${payload.price_low}/${payload.price_high}, ${payload.max_guests} hóspedes`,
        );
        continue;
      }

      const res = await fetch(`${PB_URL}/api/collections/room_types/records`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${PB_TOKEN}` },
        body: JSON.stringify(payload),
      });
      if (!res.ok) throw new Error(`POST ${payload.slug}: ${res.status} ${await res.text()}`);
      const rec = (await res.json()) as { id: string };
      created++;
      console.log(`  + ${payload.slug.padEnd(8)} criado (${rec.id})`);
    } catch (err) {
      errored++;
      console.error(`  ✗ ${payload.slug.padEnd(8)} ERRO: ${(err as Error).message}`);
    }
  }

  console.log(`\n📊 ${created} criados · ${kept} preservados · ${reset} resetados · ${errored} erros`);
  if (errored > 0) process.exit(1);
  console.log('✅ Vitrine sincronizada.\n');
}

// Só executa o seed quando rodado como entry-point (`tsx scripts/seed-room-types.ts`).
// Quando IMPORTADO (ex.: pelo teste, pra reusar decideSeedAction), NÃO roda main().
const isEntryPoint =
  typeof process !== 'undefined' &&
  Array.isArray(process.argv) &&
  fileURLToPath(import.meta.url) === path.resolve(process.argv[1] ?? '');

if (isEntryPoint) {
  main().catch((err) => {
    console.error('❌ Erro fatal:', err);
    process.exit(1);
  });
}
