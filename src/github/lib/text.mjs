/**
 * github/lib/text.mjs — Utilitários de texto (funções puras, zero deps internas)
 */

import { TYPE_OPTIONS } from './config.mjs';

// ─── slugify ─────────────────────────────────────────────────────────────────

/**
 * Converte texto em slug de branch (lowercase, hífens, max 50 chars).
 * @param {string} text
 * @returns {string}
 */
export function slugify(text) {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9\s-]/g, '')
    .replace(/\s+/g, '-')
    .substring(0, 50)
    .replace(/-+$/, '');
}

// ─── inferType ───────────────────────────────────────────────────────────────

/**
 * Infere o option ID de Type a partir do prefixo do título (feat:, fix:, etc).
 * @param {string} title
 * @returns {string|null}
 */
export function inferType(title) {
  const prefix = title.split(':')[0]?.toLowerCase().trim();
  return TYPE_OPTIONS[prefix] ?? null;
}
