/**
 * lib/vscode-profiles.mjs — Gera perfis de terminal e atalhos do VS Code
 * para multi-provider Claude Code.
 *
 * Camada pura: recebe o registry de providers e produz objetos que podem ser
 * mesclados em `settings.json` e `keybindings.json` do VS Code.
 *
 * Nunca lê/escreve segredos — só usa `apiKeyEnv` (nome da variável). O shell do
 * usuário (via ~/.bashrc) é quem deve exportar as chaves e fornecer as funções
 * `claude-<id>`.
 */

import nodePath from 'node:path';
import os from 'node:os';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';

const GIT_BASH_PATH = 'C:\\Program Files\\Git\\bin\\bash.exe';

const DEFAULT_ICONS = {
  anthropic: 'comment-discussion',
  'kimi-code': 'rocket',
  zai: 'zap',
};

const RESUME_ICONS = {
  anthropic: 'history',
  'kimi-code': 'debug-restart',
  zai: 'replay',
};

/** Capitaliza um id de provider para exibição. */
export function providerLabel(id) {
  if (id === 'kimi-code') return 'Kimi';
  if (id === 'zai') return 'Z.AI';
  return id.charAt(0).toUpperCase() + id.slice(1);
}

/** Mapeia id de provider para o nome da funcao shell (`claude-*`). */
export function providerFunctionName(id) {
  if (id === 'anthropic') return 'claude-claude';
  if (id === 'kimi-code') return 'claude-kimi';
  if (id === 'zai') return 'claude-z';
  return `claude-${id}`;
}

/** Icone para o perfil normal de um provider. */
export function providerIcon(id) {
  return DEFAULT_ICONS[id] ?? 'terminal';
}

/** Icone para o perfil de resume de um provider. */
export function resumeIcon(id) {
  return RESUME_ICONS[id] ?? 'history';
}

/** Gera o nome canônico do perfil de terminal. */
export function profileName(id, { resume = false } = {}) {
  const suffix = resume ? 'Resume ' : '';
  return `Git Bash - Claude (${suffix}${providerLabel(id)})`;
}

/** Gera o comando bash para um perfil. */
export function profileCommand(id, { resume = false } = {}) {
  const fn = providerFunctionName(id);
  const inner = resume ? `${fn} --continue || ${fn}` : fn;
  return `${inner}; exec bash -i`;
}

/**
 * Constroi o objeto `terminal.integrated.profiles.windows` com um perfil por
 * provider (normal + resume).
 *
 * @param {string[]} providerIds — ids dos providers ativos
 * @returns {Record<string, object>}
 */
export function buildTerminalProfiles(providerIds) {
  const profiles = {};
  for (const id of providerIds) {
    profiles[profileName(id)] = {
      path: GIT_BASH_PATH,
      args: ['--login', '-i', '-c', profileCommand(id)],
      icon: providerIcon(id),
      overrideName: true,
    };
    profiles[profileName(id, { resume: true })] = {
      path: GIT_BASH_PATH,
      args: ['--login', '-i', '-c', profileCommand(id, { resume: true })],
      icon: resumeIcon(id),
      overrideName: true,
    };
  }
  return profiles;
}

/**
 * Constroi keybindings para os perfis normais (Ctrl+Shift+Alt+1..N) e resume
 * (Ctrl+Shift+Alt+7..N+6).
 *
 * @param {string[]} providerIds
 * @returns {Array<object>}
 */
export function buildKeybindings(providerIds) {
  const bindings = [];
  providerIds.forEach((id, idx) => {
    const n = idx + 1;
    bindings.push({
      key: `ctrl+shift+alt+${n}`,
      command: 'workbench.action.terminal.newWithProfile',
      args: { profileName: profileName(id), location: 'editor' },
    });
    bindings.push({
      key: `ctrl+shift+alt+${n + 6}`,
      command: 'workbench.action.terminal.newWithProfile',
      args: { profileName: profileName(id, { resume: true }), location: 'editor' },
    });
  });
  return bindings;
}

/**
 * Mescla perfis de terminal no settings.json do VS Code, preservando profiles
 * do usuário e sobrescrevendo só os gerenciados (match por nome).
 *
 * @param {object} current — settings.json parseado
 * @param {Record<string, object>} profiles
 * @returns {object} settings mesclado
 */
export function mergeVsCodeSettings(current, profiles) {
  const merged = { ...current };
  const terminal = merged['terminal.integrated.profiles.windows'] || {};
  merged['terminal.integrated.profiles.windows'] = { ...terminal, ...profiles };
  return merged;
}

/**
 * Mescla keybindings, sobrescrevendo entradas com a mesma `key`.
 *
 * @param {Array<object>} current
 * @param {Array<object>} bindings
 * @returns {Array<object>}
 */
export function mergeKeybindings(current, bindings) {
  const map = new Map((current || []).map(b => [b.key, b]));
  for (const b of bindings) {
    map.set(b.key, b);
  }
  return Array.from(map.values());
}

/**
 * Resolve os caminhos dos arquivos de configuração do VS Code no sistema.
 *
 * @param {{ appData?: string }} [opts]
 * @returns {{ settingsPath: string, keybindingsPath: string }}
 */
export function resolveVsCodePaths({ appData = process.env.APPDATA } = {}) {
  const base = appData || nodePath.join(os.homedir(), 'AppData', 'Roaming');
  return {
    settingsPath: nodePath.join(base, 'Code', 'User', 'settings.json'),
    keybindingsPath: nodePath.join(base, 'Code', 'User', 'keybindings.json'),
  };
}

/**
 * Le um arquivo JSON do VS Code (tolerante a ausencia).
 *
 * @param {string} path
 * @returns {{ data: object|Array, existed: boolean }}
 */
export function readVsCodeJson(path) {
  if (!existsSync(path)) return { data: {}, existed: false };
  try {
    return { data: JSON.parse(readFileSync(path, 'utf8')), existed: true };
  } catch {
    throw new Error(`JSON invalido em ${path}`);
  }
}

/**
 * Provisiona perfis e atalhos do VS Code para multi-provider.
 *
 * @param {string[]} providerIds
 * @param {{ appData?: string, dryRun?: boolean }} [opts]
 * @returns {{ settingsPath: string, keybindingsPath: string, profilesAdded: string[], bindingsAdded: string[], wrote: boolean }}
 */
export function provisionVsCodeProfiles(providerIds, { appData, dryRun = false } = {}) {
  const { settingsPath, keybindingsPath } = resolveVsCodePaths({ appData });
  const profiles = buildTerminalProfiles(providerIds);
  const bindings = buildKeybindings(providerIds);

  const currentSettings = readVsCodeJson(settingsPath);
  const currentKeybindings = readVsCodeJson(keybindingsPath);
  const keybindingsArray = Array.isArray(currentKeybindings.data) ? currentKeybindings.data : [];

  const mergedSettings = mergeVsCodeSettings(currentSettings.data, profiles);
  const mergedKeybindings = mergeKeybindings(keybindingsArray, bindings);

  const profilesAdded = Object.keys(profiles);
  const bindingsAdded = bindings.map(b => b.key);

  if (!dryRun) {
    mkdirSync(nodePath.dirname(settingsPath), { recursive: true });
    mkdirSync(nodePath.dirname(keybindingsPath), { recursive: true });
    writeFileSync(settingsPath, JSON.stringify(mergedSettings, null, 2) + '\n', 'utf8');
    writeFileSync(keybindingsPath, JSON.stringify(mergedKeybindings, null, 2) + '\n', 'utf8');
  }

  return {
    settingsPath,
    keybindingsPath,
    profilesAdded,
    bindingsAdded,
    wrote: !dryRun && (profilesAdded.length > 0 || bindingsAdded.length > 0),
  };
}
