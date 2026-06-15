/**
 * Configurações derivadas do projeto.
 *
 * FONTE ÚNICA = scripts/manage.config.json (lido via lib/manage-config.mjs).
 * Aqui só DERIVAMOS os objetos no shape que os consumidores esperam — não
 * hardcode owner/repo/url aqui (foi o que causou o drift vemprailhadomel).
 * Secrets vêm de process.env.
 */

import { loadManageConfig } from '#lib/manage-config';

const cfg = loadManageConfig();
const site = cfg.site ?? {};
const repo = cfg.repo ?? {};
const project = cfg.githubProject ?? {};

export const PROJECT = {
  name: repo.name ?? 'fimdatrilha.com.br',
  number: project.number ?? 4,
  owner: repo.owner ?? 'groufy',
  repo: repo.name ?? 'fimdatrilha.com.br',
};

export const SITE = {
  url: site.url ?? cfg.baseUrl ?? 'https://fimdatrilha.com.br',
  name: site.name ?? 'Pousada Fim da Trilha',
  description: site.description ?? '',
};

// LEGADO: o Payload CMS foi descontinuado — os dados vêm do PocketBase (PB_URL,
// ver wrangler.toml / .env). Mantido só como override por env p/ scripts antigos.
export const CMS = {
  url: process.env.CMS_URL || '',
};

export const COOLIFY = {
  baseUrl: process.env.COOLIFY_BASE_URL || 'https://control.suevich.com',
};

export const CLOUDFLARE = {
  accountId: process.env.CF_ACCOUNT_ID || '',
};

export const CATEGORIES = {
  praia: 'praias',
  trilha: 'trilhas',
  atracao: 'atracoes',
  passeio: 'passeios',
  pousada: 'pousadas',
  restaurante: 'restaurantes',
  morro: 'morros',
  vila: 'vilas',
  ilha: 'ilhas',
  trapiche: 'trapiches',
};

export const LANGS = ['es', 'en', 'de', 'fr'];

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
