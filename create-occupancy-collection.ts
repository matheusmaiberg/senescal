/**
 * Cria a collection `room_occupancy` no PocketBase — o coração do anti-overbooking.
 *
 * Modelo: 1 linha por (unidade física, data). O índice UNIQUE(room, date) faz o
 * próprio banco recusar a 2ª reserva simultânea da mesma unidade/data (atômico,
 * à prova de corrida — sem precisar de hook no servidor PB).
 *
 * Uso:
 *   npx tsx scripts/create-occupancy-collection.ts --dry-run
 *   npx tsx scripts/create-occupancy-collection.ts
 *
 * Env (.env.local): PB_URL + (PB_SUPERUSER_EMAIL + PB_SUPERUSER_PASSWORD). Superuser (cria schema).
 */

import { readFile } from 'fs/promises';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PROJECT_ROOT = path.join(__dirname, '..');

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

type PBField = Record<string, unknown>;
const text = (name: string, required = false): PBField => ({ name, type: 'text', required });
const date = (name: string): PBField => ({ name, type: 'date', required: false });
const createdAt = (): PBField => ({ name: 'created', type: 'autodate', onCreate: true, onUpdate: false });
const select = (name: string, values: string[]): PBField => ({ name, type: 'select', required: false, maxSelect: 1, values });

async function resolveToken(pbUrl: string, env: Record<string, string>): Promise<string> {
  const direct = String(env.PB_SUPERUSER_TOKEN || env.PB_ADMIN_TOKEN || '').trim();
  if (direct && !direct.startsWith('COLE_')) return direct;
  const identity = String(env.PB_SUPERUSER_EMAIL || '').trim();
  const password = String(env.PB_SUPERUSER_PASSWORD || '').trim();
  if (identity && password) {
    const res = await fetch(`${pbUrl}/api/collections/_superusers/auth-with-password`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ identity, password }),
    });
    if (!res.ok) throw new Error(`Login de superuser falhou (${res.status}). Confira PB_SUPERUSER_* no .env.local (a senha pode ter sido rotacionada). ${await res.text()}`);
    console.log('🔑 Login de superuser OK\n');
    return ((await res.json()) as { token: string }).token;
  }
  return '';
}

async function main() {
  const DRY_RUN = process.argv.includes('--dry-run');
  const env = { ...(await loadEnv()), ...process.env };
  const PB_URL = String(env.PB_URL || env.VITE_PB_URL || '').replace(/\/$/, '');
  if (!PB_URL) {
    console.error('❌ PB_URL não definida em .env.local.');
    process.exit(1);
  }
  const TOKEN = DRY_RUN ? '' : await resolveToken(PB_URL, env);
  if (!TOKEN && !DRY_RUN) {
    console.error('❌ Não autenticou como superuser. Preencha PB_SUPERUSER_EMAIL/PASSWORD no .env.local.');
    process.exit(1);
  }
  const headers = { 'Content-Type': 'application/json', Authorization: `Bearer ${TOKEN}` };

  const fields: PBField[] = [
    text('room', true), // slug da UNIDADE física (ex.: quarto-05-hidro)
    text('date', true), // YYYY-MM-DD (uma noite)
    text('booking'), // id/externalReference da reserva dona desta linha
    select('status', ['held', 'confirmed', 'blocked']), // held=PIX pendente · confirmed=pago · blocked=bloqueio do dono
    select('source', ['booking', 'owner']),
    date('expires_at'), // held: quando o hold expira (expiração lazy)
    createdAt(),
  ];
  const indexes = [
    // O CORAÇÃO: impede 2 reservas da mesma unidade/data (atômico).
    'CREATE UNIQUE INDEX `idx_room_occupancy_room_date` ON `room_occupancy` (`room`, `date`)',
    'CREATE INDEX `idx_room_occupancy_date` ON `room_occupancy` (`date`)',
  ];
  const rules = { listRule: null, viewRule: null, createRule: null, updateRule: null, deleteRule: null };

  console.log(`\n🧱  Collection room_occupancy (anti-overbooking)${DRY_RUN ? ' (DRY RUN)' : ''}`);
  console.log(`📍 PB: ${PB_URL}`);
  console.log(`   ${fields.length} campos · ${indexes.length} índices (1 UNIQUE)\n`);

  if (DRY_RUN) {
    console.log('  ◇ room_occupancy:', fields.map((f) => f.name).join(', '));
    console.log('  ◇ UNIQUE(room, date) — impede dupla reserva da mesma unidade/data');
    console.log('\n✓ Dry-run. Pra criar: npx tsx scripts/create-occupancy-collection.ts\n');
    return;
  }

  const existRes = await fetch(`${PB_URL}/api/collections/room_occupancy`, { headers });
  if (existRes.ok) {
    console.log('  = room_occupancy já existe — nada a fazer (delete no Admin UI pra recriar).');
    return;
  }
  if (existRes.status !== 404) throw new Error(`GET room_occupancy: ${existRes.status} ${await existRes.text()}`);

  const body = { name: 'room_occupancy', type: 'base', fields, indexes, ...rules };
  const res = await fetch(`${PB_URL}/api/collections`, { method: 'POST', headers, body: JSON.stringify(body) });
  if (!res.ok) throw new Error(`POST room_occupancy: ${res.status} ${await res.text()}`);
  console.log('  + room_occupancy criada (UNIQUE room+date ativo)');
  console.log('\n✅ Pronto. O banco agora recusa dupla reserva da mesma unidade/data.\n');
}

main().catch((err) => {
  console.error('❌ Erro fatal:', err instanceof Error ? err.message : err);
  process.exit(1);
});
