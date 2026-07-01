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
const infra = cfg.infra ?? {};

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

// Infra opcional (config-driven). Precedência do Coolify: env COOLIFY_BASE_URL →
// manage.config.json `infra.coolify.baseUrl` → '' (não configurado). Sem host
// hardcoded: o valor real do projeto vive no config do consumidor, não no núcleo.
export const COOLIFY = {
  baseUrl: process.env.COOLIFY_BASE_URL || infra.coolify?.baseUrl || '',
};

// PocketBase: precedência env (PB_URL/VITE_PB_URL) e app/wrangler.toml ficam nos
// consumidores (setup/check/pocketbase); aqui expomos só o default de config,
// usado como último recurso no lugar do antigo host hardcoded.
export const POCKETBASE = {
  url: infra.pocketbase?.url || '',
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
