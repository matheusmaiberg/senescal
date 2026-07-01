/**
 * Path utilities — resolve caminhos canônicos para app/ e backend/
 *
 * [config-driven] Este módulo legado NÃO calcula mais REPO_ROOT ad-hoc
 * (resolve(__dirname,'../../..')) nem hardcoda 'app'/'backend'. Ele delega ao
 * resolvedor único (_engine/root.mjs), lendo os paths do manage.config.json.
 * Assim os importadores legados passam a ser config-driven sem quebrar.
 *
 * Todos os scripts devem usar estas constantes ao invés de
 * construir paths manualmente com __dirname + ../../..
 */
import path from 'path';
import { resolveProjectRoot, resolvePaths } from '../_engine/root.mjs';
import { loadManageConfig } from '../lib/manage-config.mjs';

const _p = resolvePaths(resolveProjectRoot(), loadManageConfig());

/** Raiz do monorepo */
export const REPO_ROOT = _p.root;

/** Diretório do app (Vite frontend) */
export const APP_DIR = _p.app;

/** Diretório do backend (Payload) */
export const CMS_DIR = _p.cms;

/** Diretório shared */
export const SHARED_DIR = path.join(_p.root, 'shared');

/** Build output do app */
export const APP_DIST = _p.dist;

/** Public dir do app */
export const APP_PUBLIC = path.join(_p.app, 'public');

/** Dados JSON do app */
export const APP_DATA = _p.data;

/** Conteúdo blog do app */
export const APP_BLOG = path.join(_p.content, 'blog');

/** Resolvedor de path relativo ao app */
export function app(...segments) {
  return path.join(_p.app, ...segments);
}

/** Resolvedor de path relativo ao backend */
export function cms(...segments) {
  return path.join(_p.cms, ...segments);
}

/** Resolvedor de path relativo à raiz */
export function root(...segments) {
  return path.join(_p.root, ...segments);
}
