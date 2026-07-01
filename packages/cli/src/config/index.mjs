/**
 * Configuracoes derivadas do projeto.
 *
 * FONTE UNICA = manage.config.json (lido via lib/manage-config.mjs).
 * Aqui so DERIVAMOS os objetos no shape que os consumidores esperam — nao
 * hardcode owner/repo/url aqui (foi o que causou drift entre projetos consumidores).
 * Secrets vem de process.env.
 */

import { loadManageConfig } from '#lib/manage-config';

const cfg = loadManageConfig();
const site = cfg.site ?? {};
const repo = cfg.repo ?? {};
const project = cfg.githubProject ?? {};

export const PROJECT = {
  name: repo.name,
  number: project.number,
  owner: repo.owner,
  repo: repo.name,
};

export const SITE = {
  url: site.url ?? cfg.baseUrl,
  name: site.name,
  description: site.description ?? '',
};

// LEGADO: o Payload CMS foi descontinuado — os dados vem do PocketBase (PB_URL,
// ver wrangler.toml / .env). Mantido so como override por env p/ scripts antigos.
export const CMS = {
  url: process.env.CMS_URL || '',
};

export const COOLIFY = {
  baseUrl: process.env.COOLIFY_BASE_URL || 'https://control.suevich.com',
};

export const CLOUDFLARE = {
  accountId: process.env.CF_ACCOUNT_ID || '',
};

/** IA bots para robots.txt */
export const IA_BOTS = [
  'GPTBot',
  'ClaudeBot',
  'PerplexityBot',
  'Google-Extended',
  'CCBot',
  'anthropic-ai',
  'Applebot-Extended',
];
