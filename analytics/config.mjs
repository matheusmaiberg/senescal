/**
 * Configuração centralizada para os scripts de analytics.
 *
 * Nunca commite credenciais neste arquivo.
 * Use variáveis de ambiente ou o arquivo service-account.json.
 */
import { readFileSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, resolve } from 'path';

const __dirname = dirname(fileURLToPath(import.meta.url));

// ─── GA4 ───
export const GA4_PROPERTY_ID = process.env.ANALYTICS_GA4_PROPERTY_ID ?? '';

// ─── Search Console ───
export const GSC_SITE_URL = process.env.ANALYTICS_GSC_SITE_URL ?? 'sc-domain:vemprailhadomel.com.br';

// ─── Service Account ───
const SERVICE_ACCOUNT_PATH = process.env.GOOGLE_APPLICATION_CREDENTIALS
  ?? resolve(__dirname, '../../app/data/analytics/service-account.json');

export function getServiceAccount() {
  try {
    const raw = readFileSync(SERVICE_ACCOUNT_PATH, 'utf-8');
    return JSON.parse(raw);
  } catch (err) {
    console.error(`❌ Não foi possível ler a service account em: ${SERVICE_ACCOUNT_PATH}`);
    console.error('   Crie uma service account no Google Cloud Console, baixe a chave JSON');
    console.error('   e salve em app/data/analytics/service-account.json');
    console.error('   Ou defina GOOGLE_APPLICATION_CREDENTIALS com o caminho absoluto.');
    process.exit(1);
  }
}

// ─── Período padrão ───
const today = new Date();
export const DEFAULT_START_DATE = process.env.ANALYTICS_START_DATE
  ?? new Date(today.getFullYear(), today.getMonth() - 1, 1).toISOString().split('T')[0];
export const DEFAULT_END_DATE = process.env.ANALYTICS_END_DATE
  ?? today.toISOString().split('T')[0];

// ─── Saída ───
export const OUTPUT_DIR = resolve(__dirname, '../../app/data/analytics');
