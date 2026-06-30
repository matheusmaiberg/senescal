/**
 * Cria/atualiza as collections do motor de reservas no PocketBase.
 *
 * Cria (idempotente):
 *   - bookings         — a reserva em si (fonte de verdade, ligada ao pagamento)
 *   - booking_events   — auditoria + idempotência de webhook (gateway_event_id UNIQUE)
 *   - orphan_webhooks  — webhooks que chegaram sem booking correspondente (debug)
 *
 * Uso:
 *   npx tsx scripts/create-booking-collections.ts --dry-run   # mostra o que faria
 *   npx tsx scripts/create-booking-collections.ts             # cria/atualiza de verdade
 *
 * Env vars (em .env.local na raiz):
 *   PB_URL                 — ex: https://reservas.control.suevich.com
 *   PB_SUPERUSER_TOKEN     — token de superuser (cria SCHEMA, não só records)
 *                            (aceita também PB_ADMIN_TOKEN ou PB_SERVICE_BFF_TOKEN)
 *
 * Idempotência (não-destrutiva):
 *   - Se a collection NÃO existe → cria com fields + indexes + rules.
 *   - Se JÁ existe → atualiza apenas as API rules e os indexes (trava de
 *     segurança createRule=null), e NÃO mexe nos fields, pra não apagar
 *     campos adicionados à mão no Admin UI. Pra recriar o schema do zero,
 *     delete a collection no Admin UI e rode de novo.
 *
 * Por que API e não Admin UI: deixa o schema versionado no git (o seed de
 * `rooms` foi feito à mão no Admin UI — aqui mudamos pra schema-as-code).
 */

import { readFile } from 'fs/promises';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PROJECT_ROOT = path.join(__dirname, '..');

/** Lê .env.local manualmente (mesmo padrão do seed-rooms, sem dep de dotenv). */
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

/* ───────────────────────── helpers de field (formato PocketBase 0.23+) ───────────────────────── */

type PBField = Record<string, unknown>;

const text = (name: string, required = false): PBField => ({ name, type: 'text', required });
const email = (name: string): PBField => ({ name, type: 'email', required: false });
const cents = (name: string): PBField => ({ name, type: 'number', required: false, onlyInt: true });
const int = (name: string): PBField => ({ name, type: 'number', required: false, onlyInt: true });
const date = (name: string): PBField => ({ name, type: 'date', required: false });
const bool = (name: string): PBField => ({ name, type: 'bool', required: false });
const json = (name: string): PBField => ({ name, type: 'json', required: false, maxSize: 2_000_000 });
const createdAt = (): PBField => ({ name: 'created', type: 'autodate', onCreate: true, onUpdate: false });
const updatedAt = (): PBField => ({ name: 'updated', type: 'autodate', onCreate: true, onUpdate: true });
const select = (name: string, values: string[]): PBField => ({
  name,
  type: 'select',
  required: false,
  maxSelect: 1,
  values,
});
const relation = (name: string, collectionId: string, cascadeDelete: boolean): PBField => ({
  name,
  type: 'relation',
  required: false,
  collectionId,
  cascadeDelete,
  maxSelect: 1,
});

/** Os 15 estados do PRD §8.1. O ciclo de vida da reserva vive aqui. */
const BOOKING_STATUSES = [
  'draft',
  'awaiting_payment',
  'payment_processing',
  'payment_failed',
  'confirmed',
  'expired',
  'cancellation_requested',
  'full_refund',
  'partial_refund',
  'no_refund',
  'checked_in',
  'completed',
  'no_show',
  'disputed',
  'manual_review',
];

interface CollectionSpec {
  name: string;
  fields: (roomsId: string | null, bookingsId: string | null) => PBField[];
  indexes: string[];
}

const SPECS: CollectionSpec[] = [
  {
    name: 'bookings',
    fields: (roomsId) => [
      // quarto + estadia
      ...(roomsId ? [relation('room', roomsId, false)] : []),
      text('room_type'),
      text('room_label'),
      int('guests'),
      text('checkin'),
      text('checkout'),
      int('nights'),
      // hóspede (LGPD: CPF é base legal de cobrança — PRD §13.1)
      text('guest_name'),
      email('guest_email'),
      text('guest_phone'),
      text('guest_cpf'),
      // ciclo de vida
      select('status', BOOKING_STATUSES),
      // valores (centavos)
      cents('total_amount'),
      cents('deposit_amount'),
      cents('remaining_amount'),
      // pagamento
      text('payment_method'),
      text('external_payment_id'),
      text('gateway_slug'),
      json('gateway_response'),
      text('pix_qrcode'),
      text('pix_payload'),
      date('paid_at'),
      int('payment_attempts'),
      // cancelamento / reembolso
      date('cancelled_at'),
      text('cancelled_reason'),
      cents('refund_amount'),
      text('refund_policy_applied'),
      // hold / e-mail
      date('hold_expires_at'),
      date('confirmation_email_sent_at'),
      // tokens (acesso por link único, HMAC)
      text('cancellation_token'),
      text('view_token'),
      text('view_token_hash'),
      // idempotência do create
      text('idempotency_key'),
      // termos / auditoria (LGPD)
      text('terms_version_accepted'),
      date('terms_accepted_at'),
      text('ip_address_hash'),
      text('user_agent_truncated'),
      text('source'),
      createdAt(),
      updatedAt(),
    ],
    indexes: [
      "CREATE UNIQUE INDEX `idx_bookings_external_payment_id` ON `bookings` (`external_payment_id`) WHERE `external_payment_id` != ''",
      "CREATE UNIQUE INDEX `idx_bookings_idempotency_key` ON `bookings` (`idempotency_key`) WHERE `idempotency_key` != ''",
      "CREATE UNIQUE INDEX `idx_bookings_cancellation_token` ON `bookings` (`cancellation_token`) WHERE `cancellation_token` != ''",
      "CREATE UNIQUE INDEX `idx_bookings_view_token_hash` ON `bookings` (`view_token_hash`) WHERE `view_token_hash` != ''",
      'CREATE INDEX `idx_bookings_status` ON `bookings` (`status`)',
      'CREATE INDEX `idx_bookings_gateway_slug` ON `bookings` (`gateway_slug`)',
    ],
  },
  {
    name: 'booking_events',
    fields: (_roomsId, bookingsId) => [
      ...(bookingsId ? [relation('booking', bookingsId, true)] : []),
      text('event'),
      text('from_status'),
      text('to_status'),
      text('actor'),
      text('gateway_event_id'),
      json('raw_payload'),
      createdAt(),
    ],
    indexes: [
      // ESTE índice é o coração da idempotência: webhook repetido → INSERT falha.
      "CREATE UNIQUE INDEX `idx_booking_events_gateway_event_id` ON `booking_events` (`gateway_event_id`) WHERE `gateway_event_id` != ''",
      'CREATE INDEX `idx_booking_events_booking` ON `booking_events` (`booking`)',
    ],
  },
  {
    name: 'orphan_webhooks',
    fields: () => [
      text('gateway_event_id'),
      json('raw_payload'),
      text('reason'),
      bool('resolved'),
      createdAt(),
    ],
    indexes: [
      "CREATE UNIQUE INDEX `idx_orphan_webhooks_gateway_event_id` ON `orphan_webhooks` (`gateway_event_id`) WHERE `gateway_event_id` != ''",
    ],
  },
];

/** Todas as collections do motor são fechadas: só o service-bff/superuser escreve. */
const LOCKED_RULES = {
  listRule: null,
  viewRule: null,
  createRule: null, // 🔒 PRD §8.3 — sem isso qualquer um cria reserva sem pagar
  updateRule: null,
  deleteRule: null,
};

/**
 * Resolve o token de superuser. Aceita, em ordem de preferência:
 *   1. Um token pronto (PB_SUPERUSER_TOKEN / PB_ADMIN_TOKEN).
 *   2. E-mail + senha de superuser (PB_SUPERUSER_EMAIL / PB_SUPERUSER_PASSWORD)
 *      — faz o login automaticamente. Mais fácil: é só o login do painel /_/.
 */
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
    if (!res.ok) {
      throw new Error(
        `Login de superuser falhou (${res.status}). Confira e-mail/senha em .env.local. ${await res.text()}`,
      );
    }
    const data = (await res.json()) as { token: string };
    console.log('🔑 Login de superuser OK\n');
    return data.token;
  }
  return '';
}

async function main() {
  const DRY_RUN = process.argv.includes('--dry-run');
  const env = { ...(await loadEnv()), ...process.env };
  const PB_URL = String(env.PB_URL || env.VITE_PB_URL || '').replace(/\/$/, '');

  if (!PB_URL) {
    console.error('❌ PB_URL não definida. Crie .env.local na raiz com:');
    console.error('     PB_URL=https://reservas.control.suevich.com');
    process.exit(1);
  }

  const TOKEN = DRY_RUN ? '' : await resolveToken(PB_URL, env);
  if (!TOKEN && !DRY_RUN) {
    console.error('❌ Não consegui autenticar como superuser.');
    console.error('   No arquivo .env.local (raiz do projeto), preencha:');
    console.error('     PB_SUPERUSER_EMAIL=seu-email-de-admin');
    console.error('     PB_SUPERUSER_PASSWORD=sua-senha-de-admin');
    console.error('   (É o mesmo login que você usa no painel /_/ do PocketBase.)');
    process.exit(1);
  }

  const headers = { 'Content-Type': 'application/json', Authorization: `Bearer ${TOKEN}` };

  console.log(`\n🧱  Criação de collections do motor de reservas${DRY_RUN ? ' (DRY RUN)' : ''}`);
  console.log(`📍 PB: ${PB_URL}\n`);

  /** GET de uma collection pelo nome. Retorna { id, fields } ou null se 404. */
  async function findCollection(
    name: string,
  ): Promise<{ id: string; fields: PBField[] } | null> {
    if (DRY_RUN) return null;
    const res = await fetch(`${PB_URL}/api/collections/${name}`, { headers });
    if (res.status === 404) return null;
    if (!res.ok) throw new Error(`GET ${name}: ${res.status} ${await res.text()}`);
    const data = (await res.json()) as { id: string; fields?: PBField[] };
    return { id: data.id, fields: data.fields ?? [] };
  }

  // Relations precisam do id da collection alvo → resolve antes.
  const roomsId = (await findCollection('rooms'))?.id ?? null;
  if (!roomsId && !DRY_RUN) {
    console.log('⚠️  Collection `rooms` não encontrada — `bookings.room` será omitida (use room_type/room_label).');
  }

  let createdCount = 0;
  let updatedCount = 0;

  for (const spec of SPECS) {
    // booking_events.booking referencia bookings → resolve agora (já pode existir do passo anterior).
    const bookingsId = spec.name === 'booking_events' ? (await findCollection('bookings'))?.id ?? null : null;
    const fields = spec.fields(roomsId, bookingsId);

    if (DRY_RUN) {
      console.log(`  ◇ ${spec.name.padEnd(16)} ${fields.length} campos · ${spec.indexes.length} índices`);
      continue;
    }

    const existing = await findCollection(spec.name);

    if (!existing) {
      const body = { name: spec.name, type: 'base', fields, indexes: spec.indexes, ...LOCKED_RULES };
      const res = await fetch(`${PB_URL}/api/collections`, {
        method: 'POST',
        headers,
        body: JSON.stringify(body),
      });
      if (!res.ok) throw new Error(`POST ${spec.name}: ${res.status} ${await res.text()}`);
      createdCount++;
      console.log(`  + ${spec.name.padEnd(16)} criada (${fields.length} campos)`);
    } else {
      // Não-destrutivo: preserva os fields atuais e só ADICIONA os que faltam
      // (por nome). Depois aplica indexes + rules — agora as colunas existem.
      const existingNames = new Set(existing.fields.map((f) => (f as { name?: string }).name));
      const missing = fields.filter((f) => !existingNames.has((f as { name?: string }).name));
      const mergedFields = [...existing.fields, ...missing];
      const res = await fetch(`${PB_URL}/api/collections/${existing.id}`, {
        method: 'PATCH',
        headers,
        body: JSON.stringify({ fields: mergedFields, indexes: spec.indexes, ...LOCKED_RULES }),
      });
      if (!res.ok) throw new Error(`PATCH ${spec.name}: ${res.status} ${await res.text()}`);
      updatedCount++;
      console.log(`  ↻ ${spec.name.padEnd(16)} já existia — +${missing.length} campos novos, indexes+rules aplicados`);
    }
  }

  if (DRY_RUN) {
    console.log('\n✓ Dry-run completo. Pra criar de verdade:');
    console.log('  npx tsx scripts/create-booking-collections.ts\n');
    return;
  }

  console.log(`\n📊 Resumo: ${createdCount} criadas · ${updatedCount} atualizadas`);
  console.log('✅ Collections do motor de reservas sincronizadas\n');
}

main().catch((err) => {
  console.error('❌ Erro fatal:', err instanceof Error ? err.message : err);
  process.exit(1);
});
