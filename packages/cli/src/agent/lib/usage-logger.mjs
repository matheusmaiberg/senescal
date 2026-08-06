/**
 * agent/lib/usage-logger.mjs — Logger de uso para comandos "stale" (--legacy).
 *
 * Comandos antigos marcados com flag --legacy são logados em
 * .prismanage/registry/usage.log para análise de depreciação.
 *
 * Critério: após 60 dias, se comando tem <5 usos/mês → candidato a deprecar.
 *
 * Uso em comandos antigos:
 *   import { logLegacyUsage } from '../agent/lib/usage-logger.mjs';
 *   logLegacyUsage('agent sync start', args);
 */

import { appendFileSync, mkdirSync, existsSync } from 'node:fs';
import nodePath from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = nodePath.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = nodePath.resolve(__dirname, '../../../../..');
const REGISTRY_DIR = nodePath.join(REPO_ROOT, '.prismanage', 'registry');
const USAGE_LOG = nodePath.join(REGISTRY_DIR, 'usage.log');

/**
 * Loga uso de comando legacy em usage.log.
 *
 * Formato: timestamp | command | sessionId | args
 *
 * @param {string} command - nome do comando (ex: "agent sync start")
 * @param {Object} [context] - contexto adicional (args, sessionId, etc.)
 */
export function logLegacyUsage(command, context = {}) {
  // Garante que o diretório existe
  if (!existsSync(REGISTRY_DIR)) {
    mkdirSync(REGISTRY_DIR, { recursive: true });
  }

  const timestamp = new Date().toISOString();
  const sessionId = process.cwd().replace(/\\/g, '/').toLowerCase();
  const args = context.args ? JSON.stringify(context.args) : '';

  const line = `${timestamp} | ${command} | ${sessionId} | ${args}\n`;
  appendFileSync(USAGE_LOG, line, 'utf8');
}

/**
 * Lê e analisa o usage.log, retornando contagem por comando.
 *
 * @returns {Object.<string, {count: number, lastUsed: string}>} contagem por comando
 */
export function analyzeUsage() {
  if (!existsSync(USAGE_LOG)) {
    return {};
  }

  const { readFileSync } = require('node:fs');
  const content = readFileSync(USAGE_LOG, 'utf8');
  const lines = content.trim().split('\n').filter(Boolean);

  const stats = {};

  for (const line of lines) {
    const [timestamp, command] = line.split(' | ').map(s => s.trim());
    if (!command) continue;

    if (!stats[command]) {
      stats[command] = { count: 0, lastUsed: null };
    }

    stats[command].count++;
    stats[command].lastUsed = timestamp;
  }

  return stats;
}

/**
 * Verifica se um comando é candidato a deprecar (<5 usos/mês após 60 dias).
 *
 * @param {string} command
 * @returns {boolean}
 */
export function isCandidateForDeprecation(command) {
  const stats = analyzeUsage();
  const cmdStats = stats[command];

  if (!cmdStats) return false;

  // Verifica se passou 60 dias desde o primeiro uso
  const { readFileSync } = require('node:fs');
  const content = readFileSync(USAGE_LOG, 'utf8');
  const lines = content.trim().split('\n').filter(Boolean);

  const firstUsage = lines.find(l => l.includes(command));
  if (!firstUsage) return false;

  const firstTimestamp = firstUsage.split(' | ')[0].trim();
  const firstDate = new Date(firstTimestamp);
  const now = new Date();
  const daysSinceFirst = (now - firstDate) / (1000 * 60 * 60 * 24);

  if (daysSinceFirst < 60) return false;

  // Calcula usos por mês
  const monthsElapsed = Math.max(1, daysSinceFirst / 30);
  const usesPerMonth = cmdStats.count / monthsElapsed;

  return usesPerMonth < 5;
}
