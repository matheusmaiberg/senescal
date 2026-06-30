/**
 * Path utilities — resolve caminhos canônicos para app/ e backend/
 *
 * Todos os scripts devem usar estas constantes ao invés de
 * construir paths manualmente com __dirname + ../../..
 */
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

/** Raiz do monorepo */
export const REPO_ROOT = path.resolve(__dirname, '../../..');

/** Diretório do app (Vite frontend) */
export const APP_DIR = path.join(REPO_ROOT, 'app');

/** Diretório do backend (Payload) */
export const CMS_DIR = path.join(REPO_ROOT, 'backend');

/** Diretório shared */
export const SHARED_DIR = path.join(REPO_ROOT, 'shared');

/** Build output do app */
export const APP_DIST = path.join(APP_DIR, 'dist');

/** Public dir do app */
export const APP_PUBLIC = path.join(APP_DIR, 'public');

/** Dados JSON do app */
export const APP_DATA = path.join(APP_DIR, 'src', 'data');

/** Conteúdo blog do app */
export const APP_BLOG = path.join(APP_DIR, 'src', 'content', 'blog');

/** Resolvedor de path relativo ao app */
export function app(...segments) {
  return path.join(APP_DIR, ...segments);
}

/** Resolvedor de path relativo ao backend */
export function cms(...segments) {
  return path.join(CMS_DIR, ...segments);
}

/** Resolvedor de path relativo à raiz */
export function root(...segments) {
  return path.join(REPO_ROOT, ...segments);
}
