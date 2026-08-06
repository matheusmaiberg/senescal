#!/usr/bin/env node
/**
 * Script de migração: agents-state.json → registry/agents.json
 *
 * Migrar todos os agentes de .prismanage/agents-state.json para
 * .prismanage/registry/agents.json, preservando personas e normalizando paths.
 *
 * Uso: node packages/cli/scripts/migrate-registry.mjs
 */

import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import nodePath from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = nodePath.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = nodePath.resolve(__dirname, '../../..');
const REGISTRY_DIR = nodePath.join(REPO_ROOT, '.prismanage', 'registry');

/**
 * Normaliza path para forward slash (POSIX).
 */
function normalizePath(p) {
  return p.replace(/\\/g, '/');
}

/**
 * Extrai worktreeId do path (último segmento ou nome da worktree).
 */
function extractWorktreeId(worktreePath) {
  const normalized = normalizePath(worktreePath);
  const segments = normalized.split('/');

  // Worktrees de agente: .claude/worktrees/agent-<hash>
  if (normalized.includes('.claude/worktrees/agent-')) {
    const match = normalized.match(/agent-([a-f0-9]+)/);
    return match ? `agent-${match[1].substring(0, 12)}` : segments[segments.length - 1];
  }

  // Worktrees de issue: worktrees/issue-<N> ou worktrees/<nome>
  if (normalized.includes('/worktrees/')) {
    const wtIndex = segments.indexOf('worktrees');
    if (wtIndex !== -1 && wtIndex < segments.length - 1) {
      return segments[wtIndex + 1];
    }
  }

  // Dir principal
  if (normalized.endsWith('prismanage.ai')) {
    return 'main';
  }

  return segments[segments.length - 1];
}

/**
 * Extrai número da issue (remove "#").
 */
function extractIssueNumber(activeIssue) {
  if (!activeIssue) return null;
  return parseInt(activeIssue.replace('#', ''), 10);
}

/**
 * Lê agents-state.json (fonte).
 */
function readAgentsState() {
  const path = nodePath.join(REPO_ROOT, '.prismanage', 'agents-state.json');
  if (!existsSync(path)) {
    console.log('agents-state.json não encontrado, pulando migração de agentes');
    return { agents: [] };
  }
  return JSON.parse(readFileSync(path, 'utf8'));
}

/**
 * Lê personas do agents.json antigo.
 */
function readPersonas() {
  const path = nodePath.join(REPO_ROOT, '.prismanage', 'agents.json');
  if (!existsSync(path)) {
    console.log('agents.json (personas) não encontrado');
    return {};
  }
  const data = JSON.parse(readFileSync(path, 'utf8'));
  return data.personas || {};
}

/**
 * Migra agents-state.json → registry/agents.json.
 */
function migrateAgents() {
  console.log('Migrando agents-state.json → registry/agents.json...');

  const agentsState = readAgentsState();
  const personas = readPersonas();
  const now = new Date().toISOString();

  const agents = {};

  for (const agent of agentsState.agents) {
    const sessionId = normalizePath(agent.session_id || '').toLowerCase();
    const worktreePath = normalizePath(agent.worktree_path || '');
    const worktreeId = extractWorktreeId(worktreePath);
    const activeIssue = extractIssueNumber(agent.active_issue);

    // Worktree principal recebe persona "orquestrador" por default
    const isMain = worktreeId === 'main';
    const persona = isMain ? 'orquestrador' : null;
    const personaData = persona ? personas[persona] : null;

    agents[sessionId] = {
      id: sessionId,
      sessionId: sessionId,
      worktreeId: worktreeId,
      persona: persona,
      personaName: personaData?.name || null,
      provider: 'anthropic', // Default, pode ser detectado via config
      status: 'active',
      activeIssue: activeIssue,
      lastSeenAt: now,
    };
  }

  const data = {
    version: 1,
    agents: agents,
    personas: personas,
  };

  const outputPath = nodePath.join(REGISTRY_DIR, 'agents.json');
  writeFileSync(outputPath, JSON.stringify(data, null, 2) + '\n', 'utf8');

  console.log(`✓ ${Object.keys(agents).length} agentes migrados`);
  console.log(`✓ ${Object.keys(personas).length} personas preservadas`);
}

/**
 * Atualiza activeIssue do agente principal para #436 (issue atual).
 */
function updateMainAgent() {
  const path = nodePath.join(REGISTRY_DIR, 'agents.json');
  if (!existsSync(path)) return;

  const data = JSON.parse(readFileSync(path, 'utf8'));
  const mainSessionId = normalizePath(REPO_ROOT).toLowerCase();

  if (data.agents[mainSessionId]) {
    data.agents[mainSessionId].activeIssue = 436;
    data.agents[mainSessionId].lastSeenAt = new Date().toISOString();
    writeFileSync(path, JSON.stringify(data, null, 2) + '\n', 'utf8');
    console.log('✓ Agente principal atualizado para issue #436');
  }
}

// Main
try {
  migrateAgents();
  updateMainAgent();
  console.log('\nMigração concluída com sucesso!');
} catch (err) {
  console.error('Erro na migração:', err);
  process.exit(1);
}
