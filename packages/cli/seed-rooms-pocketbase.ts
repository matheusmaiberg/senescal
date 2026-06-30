/**
 * Seed dos 10 quartos no PocketBase.
 *
 * Uso:
 *   npx tsx scripts/seed-rooms-pocketbase.ts --dry-run   # mostra payload sem enviar
 *   npx tsx scripts/seed-rooms-pocketbase.ts             # executa de verdade
 *
 * Env vars necessárias (em .env.local na raiz do projeto):
 *   PB_URL                 — ex: https://reservas.control.suevich.com
 *   PB_SERVICE_BFF_TOKEN   — API token long-lived da service-bff
 *
 * Idempotente: re-executável sem efeito colateral (PATCH se slug já existe).
 *
 * Pra mais detalhes: docs/arquitetura/rooms/SEED-RUNBOOK.md
 */

import { readFile } from 'fs/promises';
import path from 'path';
import { fileURLToPath } from 'url';
import { ROOMS, toPocketBasePayload } from '../app/src/data/rooms/index';
import { loadFeriadosAplicaveis, buildSpecialPeriodsForRoom } from './feriados-to-special-periods';
import { mergePreservingOwnerEdits, countOwnerPeriods, type ExistingRecord } from './rooms-seed-merge';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PROJECT_ROOT = path.join(__dirname, '..');

/** Lê .env.local manualmente (sem dotenv dep) */
async function loadEnv(): Promise<Record<string, string>> {
  const envPath = path.join(PROJECT_ROOT, '.env.local');
  try {
    const content = await readFile(envPath, 'utf-8');
    const env: Record<string, string> = {};
    for (const line of content.split('\n')) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith('#')) continue;
      const eq = trimmed.indexOf('=');
      if (eq === -1) continue;
      const k = trimmed.slice(0, eq).trim();
      const v = trimmed.slice(eq + 1).trim().replace(/^["']|["']$/g, '');
      env[k] = v;
    }
    return env;
  } catch {
    return {};
  }
}

async function main() {
  const DRY_RUN = process.argv.includes('--dry-run');
  const FORCE = process.argv.includes('--force');
  const env = { ...(await loadEnv()), ...process.env };
  const PB_URL = String(env.PB_URL || env.VITE_PB_URL || '').replace(/\/$/, '');
  const PB_TOKEN = String(env.PB_SERVICE_BFF_TOKEN || env.PB_ADMIN_TOKEN || '');

  if (!PB_URL) {
    console.error('❌ PB_URL não definida. Crie .env.local na raiz com:');
    console.error('     PB_URL=https://reservas.control.suevich.com');
    process.exit(1);
  }

  if (!PB_TOKEN && !DRY_RUN) {
    console.error('❌ PB_SERVICE_BFF_TOKEN não definido em .env.local.');
    console.error('   Gere no Admin UI do PocketBase → seu user → API tokens.');
    console.error('   Em dry-run isso é OK; pra rodar de verdade, gere o token.');
    process.exit(1);
  }

  console.log(`\n🛏️  Seed de quartos${DRY_RUN ? ' (DRY RUN)' : ''}`);
  console.log(`📍 PB: ${PB_URL}`);
  console.log(`📦 ${ROOMS.length} quartos carregados de app/src/data/rooms/`);

  const feriados = await loadFeriadosAplicaveis();
  console.log(`📅 ${feriados.length} feriados aplicáveis (Nacional + PR + Paranaguá)`);

  const payloads = ROOMS.map((room) => {
    const periods = buildSpecialPeriodsForRoom(room, feriados);
    const roomWithPeriods = {
      ...room,
      pricing: { ...room.pricing, specialPeriods: periods },
    };
    return toPocketBasePayload(roomWithPeriods);
  });

  console.log(`✨ ${payloads.length} payloads montados\n`);

  if (DRY_RUN) {
    console.log('═══════════════════════════════════════');
    console.log('🔍 DRY RUN — não vai enviar pro PB');
    console.log('═══════════════════════════════════════\n');
    for (const p of payloads) {
      const periodsCount = p.metadata_json.pricing.specialPeriods.length;
      const priceFormatted = (p.base_price_cents / 100).toFixed(0).padStart(5);
      console.log(
        `  ✓ ${p.slug.padEnd(22)} cap=${p.capacity} base=R$${priceFormatted} category=${p.category.padEnd(8)} specialPeriods=${periodsCount}`,
      );
    }
    const totalSize = JSON.stringify(payloads).length;
    const maxMeta = Math.max(...payloads.map((p) => JSON.stringify(p.metadata_json).length));
    console.log(`\n📊 Payload total: ${(totalSize / 1024).toFixed(1)} KB`);
    console.log(`📊 Maior metadata_json: ${(maxMeta / 1024).toFixed(1)} KB`);
    console.log('\n✓ Dry-run completo. Pra executar de verdade:');
    console.log('  npx tsx scripts/seed-rooms-pocketbase.ts\n');
    process.exit(0);
  }

  /* Real run — upsert via API */
  let created = 0, updated = 0, errored = 0;

  for (const payload of payloads) {
    try {
      const findUrl = `${PB_URL}/api/collections/rooms/records?filter=${encodeURIComponent(`slug="${payload.slug}"`)}&perPage=1`;
      const findRes = await fetch(findUrl, {
        headers: { Authorization: `Bearer ${PB_TOKEN}` },
      });
      if (!findRes.ok) throw new Error(`Find ${payload.slug}: ${findRes.status} ${await findRes.text()}`);
      const findData = (await findRes.json()) as { items: ExistingRecord[] };
      const existing = findData.items?.[0];

      if (existing) {
        // Merge não-destrutivo: preserva o que o dono editou no painel (a menos que --force).
        const body = FORCE ? payload : mergePreservingOwnerEdits(payload, existing);
        const res = await fetch(`${PB_URL}/api/collections/rooms/records/${existing.id}`, {
          method: 'PATCH',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${PB_TOKEN}`,
          },
          body: JSON.stringify(body),
        });
        if (!res.ok) throw new Error(`PATCH ${payload.slug}: ${res.status} ${await res.text()}`);
        updated++;
        const ownerKept = FORCE ? 0 : countOwnerPeriods(existing);
        const how = FORCE ? 'sobrescrito (--force)' : `merge · ${ownerKept} período(s) do dono mantido(s)`;
        console.log(`  ↻ ${payload.slug.padEnd(22)} ${how} (${existing.id})`);
      } else {
        const res = await fetch(`${PB_URL}/api/collections/rooms/records`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${PB_TOKEN}`,
          },
          body: JSON.stringify(payload),
        });
        if (!res.ok) throw new Error(`POST ${payload.slug}: ${res.status} ${await res.text()}`);
        const createdRec = (await res.json()) as { id: string };
        created++;
        console.log(`  + ${payload.slug.padEnd(22)} criado (${createdRec.id})`);
      }
    } catch (err) {
      errored++;
      console.error(`  ✗ ${payload.slug.padEnd(22)} ERRO: ${(err as Error).message}`);
    }
  }

  console.log(`\n📊 Resumo: ${created} criados · ${updated} atualizados · ${errored} erros`);
  if (errored > 0) process.exit(1);
  console.log(`✅ ${ROOMS.length} quartos sincronizados com sucesso\n`);
}

main().catch((err) => {
  console.error('❌ Erro fatal:', err);
  process.exit(1);
});
