/**
 * Cria/atualiza as collections do PAINEL ADMIN de quartos (vitrine + auditoria)
 * e adiciona o campo `role` na collection `users`.
 *
 * Cria (idempotente, não-destrutivo):
 *   - room_types  — a VITRINE (3 cards: Casal/Triplo/Suíte) que o site mostra e
 *                   o dono edita. list/view público (active=true); escrita fechada.
 *   - room_audit  — log de quem mudou o quê no painel (LGPD/responsabilização).
 *   - users.role  — adiciona o campo select role (owner/staff/dev) sem mexer no resto.
 *
 * Uso:
 *   npx tsx scripts/create-rooms-admin-collections.ts --dry-run
 *   npx tsx scripts/create-rooms-admin-collections.ts
 *
 * Env (.env.local na raiz): PB_URL + (PB_SUPERUSER_EMAIL + PB_SUPERUSER_PASSWORD)
 *   — precisa de SUPERUSER (cria schema, não só records).
 *
 * Depois deste script, rode o seed da vitrine:
 *   npx tsx scripts/seed-room-types.mts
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

/* ── helpers de field (formato PocketBase 0.23+) ── */
type PBField = Record<string, unknown>;
const text = (name: string, required = false): PBField => ({ name, type: 'text', required });
const int = (name: string): PBField => ({ name, type: 'number', required: false, onlyInt: true });
const bool = (name: string): PBField => ({ name, type: 'bool', required: false });
const json = (name: string): PBField => ({ name, type: 'json', required: false, maxSize: 200_000 });
const createdAt = (): PBField => ({ name: 'created', type: 'autodate', onCreate: true, onUpdate: false });
const updatedAt = (): PBField => ({ name: 'updated', type: 'autodate', onCreate: true, onUpdate: true });
const select = (name: string, values: string[]): PBField => ({ name, type: 'select', required: false, maxSelect: 1, values });
const relation = (name: string, collectionId: string, cascadeDelete: boolean): PBField => ({
  name, type: 'relation', required: false, collectionId, cascadeDelete, maxSelect: 1,
});

async function resolveToken(pbUrl: string, env: Record<string, string>): Promise<string> {
  const direct = String(env.PB_SUPERUSER_TOKEN || env.PB_ADMIN_TOKEN || '').trim();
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
    console.error('❌ Não autenticou como superuser. Em .env.local preencha:');
    console.error('     PB_SUPERUSER_EMAIL=... / PB_SUPERUSER_PASSWORD=...');
    process.exit(1);
  }
  const headers = { 'Content-Type': 'application/json', Authorization: `Bearer ${TOKEN}` };

  console.log(`\n🧱  Collections do painel admin de quartos${DRY_RUN ? ' (DRY RUN)' : ''}`);
  console.log(`📍 PB: ${PB_URL}\n`);

  async function findCollection(name: string): Promise<{ id: string; fields: PBField[] } | null> {
    if (DRY_RUN) return null;
    const res = await fetch(`${PB_URL}/api/collections/${name}`, { headers });
    if (res.status === 404) return null;
    if (!res.ok) throw new Error(`GET ${name}: ${res.status} ${await res.text()}`);
    const data = (await res.json()) as { id: string; fields?: PBField[] };
    return { id: data.id, fields: data.fields ?? [] };
  }

  /* ── 1) room_types (vitrine) — list/view público (active=true), escrita fechada ── */
  const roomTypesFields: PBField[] = [
    text('slug', true),
    text('label_pt', true),
    int('display_order'),
    bool('active'),
    text('photo'),
    text('video_id'),
    int('price_low'),
    int('price_high'),
    int('max_guests'),
    json('metadata_json'),
    createdAt(),
    updatedAt(),
  ];
  const roomTypesPublicRules = {
    listRule: 'active = true',
    viewRule: 'active = true',
    createRule: null,
    updateRule: null,
    deleteRule: null,
  };
  const roomTypesIndexes = ['CREATE UNIQUE INDEX `idx_room_types_slug` ON `room_types` (`slug`)'];

  /* ── 2) room_audit — tudo fechado (só service/superuser) ── */
  const usersCol = await findCollection('users');
  const usersId = usersCol?.id ?? null;
  const roomAuditFields: PBField[] = [
    ...(usersId ? [relation('user', usersId, false)] : []),
    text('room_slug'),
    text('action'),
    json('before_json'),
    json('after_json'),
    createdAt(),
  ];
  const lockedRules = { listRule: null, viewRule: null, createRule: null, updateRule: null, deleteRule: null };

  const baseSpecs = [
    { name: 'room_types', fields: roomTypesFields, indexes: roomTypesIndexes, rules: roomTypesPublicRules },
    { name: 'room_audit', fields: roomAuditFields, indexes: [], rules: lockedRules },
  ];

  let created = 0, updated = 0;
  for (const spec of baseSpecs) {
    if (DRY_RUN) {
      console.log(`  ◇ ${spec.name.padEnd(12)} ${spec.fields.length} campos · ${spec.indexes.length} índices`);
      continue;
    }
    const existing = await findCollection(spec.name);
    if (!existing) {
      const body = { name: spec.name, type: 'base', fields: spec.fields, indexes: spec.indexes, ...spec.rules };
      const res = await fetch(`${PB_URL}/api/collections`, { method: 'POST', headers, body: JSON.stringify(body) });
      if (!res.ok) throw new Error(`POST ${spec.name}: ${res.status} ${await res.text()}`);
      created++;
      console.log(`  + ${spec.name.padEnd(12)} criada (${spec.fields.length} campos)`);
    } else {
      const existingNames = new Set(existing.fields.map((f) => (f as { name?: string }).name));
      const missing = spec.fields.filter((f) => !existingNames.has((f as { name?: string }).name));
      const mergedFields = [...existing.fields, ...missing];
      const res = await fetch(`${PB_URL}/api/collections/${existing.id}`, {
        method: 'PATCH',
        headers,
        body: JSON.stringify({ fields: mergedFields, indexes: spec.indexes, ...spec.rules }),
      });
      if (!res.ok) throw new Error(`PATCH ${spec.name}: ${res.status} ${await res.text()}`);
      updated++;
      console.log(`  ↻ ${spec.name.padEnd(12)} já existia — +${missing.length} campos, indexes+rules aplicados`);
    }
  }

  /* ── 3) users.role — adiciona o select sem mexer no resto (preserva auth) ── */
  if (DRY_RUN) {
    console.log('  ◇ users        +1 campo (role: owner/staff/dev)');
  } else if (usersCol) {
    const hasRole = usersCol.fields.some((f) => (f as { name?: string }).name === 'role');
    if (hasRole) {
      console.log('  = users        já tem `role` — nada a fazer');
    } else {
      const mergedFields = [...usersCol.fields, select('role', ['owner', 'staff', 'dev'])];
      // NÃO passamos rules aqui: preservamos as regras de auth da collection users.
      const res = await fetch(`${PB_URL}/api/collections/${usersCol.id}`, {
        method: 'PATCH',
        headers,
        body: JSON.stringify({ fields: mergedFields }),
      });
      if (!res.ok) throw new Error(`PATCH users: ${res.status} ${await res.text()}`);
      updated++;
      console.log('  ↻ users        +1 campo `role` (owner/staff/dev)');
    }
  } else {
    console.log('  ⚠️  users      collection não encontrada — pulei o campo role');
  }

  if (DRY_RUN) {
    console.log('\n✓ Dry-run completo. Pra criar de verdade:');
    console.log('  npx tsx scripts/create-rooms-admin-collections.ts\n');
    return;
  }
  console.log(`\n📊 Resumo: ${created} criadas · ${updated} atualizadas`);
  console.log('✅ Collections do painel prontas. Próximo: npx tsx scripts/seed-room-types.mts\n');
  console.log('   Depois, crie o usuário do Gui no Admin UI (collection users, role=owner).\n');
}

main().catch((err) => {
  console.error('❌ Erro fatal:', err instanceof Error ? err.message : err);
  process.exit(1);
});
