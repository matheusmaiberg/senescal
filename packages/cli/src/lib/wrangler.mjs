/**
 * lib/wrangler.mjs — Helpers read-only para diagnóstico de configuração wrangler.
 *
 * Usado pelos plugins setup/check/cloudflare e setup/check/wrangler.
 * Não faz mutações nem deploys.
 */

import { readFileSync, existsSync } from 'node:fs';
import nodePath from 'node:path';
import * as TOML from 'smol-toml';
import { run } from './run.mjs';

const WRANGLER_TIMEOUT = 60_000;

function stripJsonComments(raw) {
  // Remove comentários de linha (//) e bloco (/* */) de forma simples.
  // Preserva strings básicas delimitadas por " (não lida com escaped quotes internos).
  let result = '';
  let inString = false;
  let inLineComment = false;
  let inBlockComment = false;

  for (let i = 0; i < raw.length; i += 1) {
    const c = raw[i];
    const next = raw[i + 1];

    if (inLineComment) {
      if (c === '\n' || c === '\r') {
        inLineComment = false;
        result += c;
      }
      continue;
    }

    if (inBlockComment) {
      if (c === '*' && next === '/') {
        inBlockComment = false;
        i += 1;
      }
      continue;
    }

    if (inString) {
      result += c;
      if (c === '"' && raw[i - 1] !== '\\') inString = false;
      continue;
    }

    if (c === '"') {
      inString = true;
      result += c;
      continue;
    }

    if (c === '/' && next === '/') {
      inLineComment = true;
      i += 1;
      continue;
    }

    if (c === '/' && next === '*') {
      inBlockComment = true;
      i += 1;
      continue;
    }

    result += c;
  }

  return result;
}

export function parseWranglerConfig(raw, ext) {
  if (ext === '.jsonc' || ext === '.json') {
    return JSON.parse(stripJsonComments(raw));
  }
  return TOML.parse(raw);
}

export function findWranglerConfig(paths) {
  const candidates = [
    nodePath.join(paths.root, 'wrangler.jsonc'),
    nodePath.join(paths.root, 'wrangler.toml'),
    nodePath.join(paths.app, 'wrangler.toml'),
  ];
  for (const candidate of candidates) {
    if (existsSync(candidate)) {
      const ext = nodePath.extname(candidate);
      const raw = readFileSync(candidate, 'utf-8');
      const config = parseWranglerConfig(raw, ext);
      return { path: candidate, config };
    }
  }
  return null;
}

export function findWranglerBinary(cwd) {
  for (const program of ['wrangler', 'npx']) {
    try {
      const args = program === 'npx' ? ['--no-install', 'wrangler', '--version'] : ['--version'];
      const res = run(program, args, { cwd, timeout: WRANGLER_TIMEOUT });
      if (res.ok) return { program, hasPrefix: program === 'npx' };
    } catch { /* tenta próximo */ }
  }
  return null;
}

export function wranglerArgs(base, hasPrefix) {
  return hasPrefix ? ['--no-install', 'wrangler', ...base] : base;
}
