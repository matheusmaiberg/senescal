/**
 * Configurações centralizadas do projeto
 *
 * Valores estáticos (não secrets) que são usados em múltiplos scripts.
 * Secrets devem vir de process.env via utils/env.js
 */

export const PROJECT = {
  name: 'vemprailhadomel.com.br',
  number: 4,
  owner: 'matheusmaiberg',
  repo: 'vemprailhadomel.com.br',
};

export const SITE = {
  url: 'https://vemprailhadomel.com.br',
  name: 'Vem Pra Ilha do Mel',
  description:
    'Guia turistico completo e independente da Ilha do Mel, litoral do Parana, Brasil. Praias, trilhas, pousadas, restaurantes, passeios e dicas praticas para planejar sua viagem.',
};

export const CMS = {
  url: process.env.CMS_URL || 'https://admin.vemprailhadomel.com.br',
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
