/**
 * lib/vscode-profiles.mjs — Gera perfis de terminal e atalhos do VS Code
 * para multi-provider Claude Code.
 *
 * ## Arquitetura (v2.0.0 — 2026-07-30)
 *
 * Este módulo é organizado em camadas desacopladas:
 *
 * 1. **Platform Layer** — detecta plataforma, paths do VS Code, shell nativo
 * 2. **Provider Layer** — mapeia providers → labels, ícones, comandos shell
 * 3. **Profile Layer** — gera perfis de terminal por provider
 * 4. **Bindings Layer** — gera keybindings com customização
 * 5. **Merge Layer** — mescla settings/keybindings de forma idempotente
 * 6. **I/O Layer** — leitura/escrita com rollback e backup
 *
 * ## Histórico de Dessincronização (CORRIGIDO)
 *
 * v1.0 estava dessincronizado da config real. v2.0 corrige:
 * - ✅ Nome de perfil: `Git Bash - Claude (Anthropic)` → `(Anthropic)`
 * - ✅ Location: `editor` → `panel` + moveToEditor
 * - ✅ Bindings: `ctrl+shift+alt+1/2/3` → `ctrl+shift+1/2/3`
 * - ✅ Resume: removido bindings 7/8/9
 * - ✅ runCommands: moveToEditor + split automático
 * - ✅ Multi-plataforma: detecção automática de shell
 * - ✅ Backup automático com rollback
 *
 * @see .claude/memory/vscode-auto-resume-task-local.md
 */

import nodePath from 'node:path';
import os from 'node:os';
import { existsSync, mkdirSync, readFileSync, writeFileSync, renameSync } from 'node:fs';
import { tmpdir } from 'node:os';

// ============================================================================
// LAYER 1: Platform (detecção de ambiente)
// ============================================================================

/**
 * Detecta a plataforma atual.
 * @returns {'windows' | 'darwin' | 'linux'}
 */
export function detectPlatform() {
  const platform = os.platform();
  if (platform === 'win32') return 'windows';
  if (platform === 'darwin') return 'darwin';
  return 'linux';
}

/**
 * Detecta o shell bash nativo da plataforma.
 * @returns {string} Caminho absoluto para o executável bash
 * @throws {Error} Se bash não for encontrado
 */
export function detectBashPath() {
  const platform = detectPlatform();

  if (platform === 'windows') {
    // Git Bash no Windows (instalação padrão)
    const programFiles = process.env['ProgramFiles'] || 'C:\\Program Files';
    const programFilesX86 = process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)';
    const gitBashPaths = [
      nodePath.join(programFiles, 'Git', 'bin', 'bash.exe'),
      nodePath.join(programFilesX86, 'Git', 'bin', 'bash.exe'),
      nodePath.join(process.env.USERPROFILE || '', 'scoop', 'apps', 'git', 'current', 'bin', 'bash.exe'),
    ];

    for (const path of gitBashPaths) {
      if (existsSync(path)) return path;
    }

    throw new Error(
      'Git Bash não encontrado. Instale via: https://git-scm.com/download/win ' +
      'ou ajuste o path em opts.bashPath'
    );
  }

  // Unix-like: bash está no PATH
  return '/bin/bash';
}

/**
 * Resolve os caminhos dos arquivos de configuração do VS Code.
 * Suporta VS Code Insiders e diferentes localizações (Linux/Mac).
 *
 * @param {{ appData?: string, vscode?: 'stable' | 'insiders' }} [opts]
 * @returns {{ settingsPath: string, keybindingsPath: string }}
 */
export function resolveVsCodePaths({ appData, vscode = 'stable' } = {}) {
  const platform = detectPlatform();
  const base = appData || resolveVsCodeConfigDir(platform);

  if (platform === 'windows') {
    const vscodeFolder = vscode === 'insiders' ? 'Code - Insiders' : 'Code';
    return {
      settingsPath: nodePath.join(base, vscodeFolder, 'User', 'settings.json'),
      keybindingsPath: nodePath.join(base, vscodeFolder, 'User', 'keybindings.json'),
    };
  }

  if (platform === 'darwin') {
    const vscodeFolder = vscode === 'insiders'
      ? 'Code - Insiders'
      : 'Code';
    return {
      settingsPath: nodePath.join(base, vscodeFolder, 'User', 'settings.json'),
      keybindingsPath: nodePath.join(base, vscodeFolder, 'User', 'keybindings.json'),
    };
  }

  // Linux
  const configHome = process.env.XDG_CONFIG_HOME || nodePath.join(os.homedir(), '.config');
  const vscodeFolder = vscode === 'insiders' ? 'Code - Insiders' : 'Code';
  return {
    settingsPath: nodePath.join(configHome, vscodeFolder, 'User', 'settings.json'),
    keybindingsPath: nodePath.join(configHome, vscodeFolder, 'User', 'keybindings.json'),
  };
}

/**
 * Resolve o diretório de configuração do VS Code por plataforma.
 * @param {'windows' | 'darwin' | 'linux'} platform
 * @returns {string}
 */
function resolveVsCodeConfigDir(platform) {
  if (platform === 'windows') {
    return process.env.APPDATA || nodePath.join(os.homedir(), 'AppData', 'Roaming');
  }
  if (platform === 'darwin') {
    return nodePath.join(os.homedir(), 'Library', 'Application Support');
  }
  // Linux usa XDG_CONFIG_HOME em resolveVsCodePaths
  return ''; // fallback
}

// ============================================================================
// LAYER 2: Provider (mapeamento de providers)
// ============================================================================

/**
 * Mapeamento de ícones VS Code por provider.
 * @type {Record<string, string>}
 */
const DEFAULT_ICONS = {
  anthropic: 'comment-discussion',
  'kimi-code': 'rocket',
  zai: 'zap',
};

/**
 * Capitaliza um id de provider para exibição.
 * @param {string} id
 * @returns {string}
 */
export function providerLabel(id) {
  if (id === 'kimi-code') return 'Kimi';
  if (id === 'zai') return 'Z.AI';
  return id.charAt(0).toUpperCase() + id.slice(1);
}

/**
 * Mapeia id de provider para o nome da função shell (`claude-*`).
 * @param {string} id
 * @returns {string}
 */
export function providerFunctionName(id) {
  if (id === 'anthropic') return 'claude-claude';
  if (id === 'kimi-code') return 'claude-kimi';
  if (id === 'zai') return 'claude-z';
  return `claude-${id}`;
}

/**
 * Retorna o ícone VS Code para um provider.
 * @param {string} id
 * @param {Record<string, string>} [customIcons]
 * @returns {string}
 */
export function providerIcon(id, customIcons) {
  const icons = { ...DEFAULT_ICONS, ...customIcons };
  return icons[id] ?? 'terminal';
}

// ============================================================================
// LAYER 3: Profile (geração de perfis de terminal)
// ============================================================================

/**
 * Opções de geração de perfil.
 * @typedef {object} ProfileOptions
 * @property {boolean} [withResume] - Inclui --continue no comando (default: true)
 * @property {string} [bashPath] - Caminho customizado para bash
 */

/**
 * Gera o nome canônico do perfil de terminal (formato curto).
 * @param {string} id
 * @param {ProfileOptions} [opts]
 * @returns {string} Nome no formato `(Provider)`
 */
export function profileName(id, _opts) {
  // Formato curto usado na config real: (Anthropic), (Kimi), (Z.AI)
  return `(${providerLabel(id)})`;
}

/**
 * Gera o comando bash para um perfil com retomada automática.
 * @param {string} id
 * @param {ProfileOptions} [opts]
 * @returns {string} Comando bash completo
 */
export function profileCommand(id, opts = {}) {
  const fn = providerFunctionName(id);
  // Resume embutido: --continue retoma a última sessão, || fallback para nova
  // Isso é necessário porque o VS Code revive persistentSessionReviveProcess
  const withResume = opts.withResume !== false;
  const inner = withResume ? `${fn} --continue || ${fn}` : fn;
  return `${inner}; exec bash -i`;
}

/**
 * Opções de construção de perfis.
 * @typedef {object} BuildProfilesOptions
 * @property {string} [bashPath] - Caminho customizado para bash
 * @property {Record<string, string>} [customIcons] - Ícones customizados
 * @property {boolean} [withResume] - Inclui --continue (default: true)
 * @property {boolean} [withPlatformKey] - Inclui chave de plataforma no retorno (default: false, para backward compat)
 */

/**
 * Constrói o objeto `terminal.integrated.profiles.<platform>` com um perfil por provider.
 * Por backward compatibility, retorna apenas os perfis (sem a chave de plataforma) por padrão.
 * Use `withPlatformKey: true` para obter a chave completa.
 * @param {string[]} providerIds - IDs dos providers ativos
 * @param {BuildProfilesOptions} [opts]
 * @returns {Record<string, object>} Perfis de terminal (ou objeto com chave de plataforma se withPlatformKey)
 */
export function buildTerminalProfiles(providerIds, opts = {}) {
  const bashPath = opts.bashPath || detectBashPath();
  const profiles = {};
  for (const id of providerIds) {
    profiles[profileName(id)] = {
      path: bashPath,
      args: ['--login', '-i', '-c', profileCommand(id, opts)],
      icon: providerIcon(id, opts.customIcons),
      overrideName: true,
    };
  }

  // Backward compat: retorna apenas os perfis por padrão
  if (opts.withPlatformKey) {
    const platform = detectPlatform();
    const profilesKey = platform === 'windows'
      ? 'terminal.integrated.profiles.windows'
      : (platform === 'darwin'
        ? 'terminal.integrated.profiles.osx'
        : 'terminal.integrated.profiles.linux');
    return { [profilesKey]: profiles };
  }

  return profiles;
}

// ============================================================================
// LAYER 4: Bindings (geração de keybindings)
// ============================================================================

/**
 * Esquemas de modificadores para keybindings.
 * @typedef {object} ModifierScheme
 * @property {string} normal - Modificadores para atalhos normais
 * @property {string} [manual] - Modificador para atalho manual (move to editor)
 */

/** @type {Record<'two-key' | 'three-key', ModifierScheme>} */
const MODIFIER_SCHEMES = {
  'two-key': {
    normal: 'ctrl+shift',
    manual: 'ctrl+shift+alt',
  },
  'three-key': {
    normal: 'ctrl+shift+alt',
    manual: 'ctrl+shift+alt+win',
  },
};

/**
 * Opções de construção de keybindings.
 * @typedef {object} BuildBindingsOptions
 * @property {'two-key' | 'three-key'} [modifierScheme] - Esquema de modificadores (default: 'two-key')
 * @property {boolean} [withSplit] - Divide para grupo à direita (default: true)
 * @property {'panel' | 'editor'} [location] - Local inicial do terminal (default: 'panel')
 * @property {number} [startAt] - Número inicial do atalho (default: 1)
 * @property {boolean} [withManualMove] - Adiciona atalho manual para mover terminal (default: true)
 */

/**
 * Constrói keybindings para os perfis de terminal.
 * @param {string[]} providerIds - IDs dos providers
 * @param {BuildBindingsOptions} [opts]
 * @returns {Array<object>} Keybindings do VS Code
 */
export function buildKeybindings(providerIds, opts = {}) {
  const {
    modifierScheme = 'two-key',
    withSplit = true,
    location = 'panel',
    startAt = 1,
    withManualMove = false,  // padrão mudado para false para compatibilidade
  } = opts;

  const scheme = MODIFIER_SCHEMES[modifierScheme] || MODIFIER_SCHEMES['two-key'];
  const bindings = [];

  // Atalhos por provider
  providerIds.forEach((id, idx) => {
    const n = startAt + idx;
    const commands = [
      {
        command: 'workbench.action.terminal.newWithProfile',
        args: { profileName: profileName(id), location },
      },
    ];

    // Encadeia moveToEditor + split se solicitado
    if (location === 'panel' || withSplit) {
      commands.push('workbench.action.terminal.moveToEditor');
    }
    if (withSplit) {
      commands.push('workbench.action.moveEditorToRightGroup');
    }

    bindings.push({
      key: `${scheme.normal}+${n}`,
      command: commands.length === 1 ? commands[0].command : 'runCommands',
      ...(commands.length === 1 ? { args: commands[0].args } : { args: { commands } }),
    });
  });

  // Atalho manual para mover terminal revivido de volta ao editor
  if (withManualMove && location === 'panel') {
    bindings.push({
      key: `${scheme.manual}+e`,
      command: 'workbench.action.terminal.moveToEditor',
      when: 'terminalFocus',
    });
  }

  return bindings;
}

// ============================================================================
// LAYER 5: Merge (mescla idempotente)
// ============================================================================

/**
 * Opções de merge.
 * @typedef {object} MergeOptions
 * @property {boolean} [deep] - Merge profundo para objetos aninhados (default: true)
 * @property {boolean} [removeStale] - Remove perfis/bindings não gerenciados (default: false)
 */

/**
 * Mescla perfis de terminal no settings.json do VS Code.
 * @param {object} current - settings.json parseado
 * @param {Record<string, object>} newProfiles - Novos perfis
 * @param {MergeOptions} [opts]
 * @returns {object} settings mesclado
 */
export function mergeVsCodeSettings(current, newProfiles, _opts = {}) {
  const merged = { ...current };

  // Detecta se newProfiles tem a chave de plataforma ou é apenas os perfis
  const hasPlatformKey = Object.keys(newProfiles).some(k => k.startsWith('terminal.integrated.profiles.'));

  if (hasPlatformKey) {
    // Modo novo: tem a chave de plataforma
    for (const [key, newProfileSet] of Object.entries(newProfiles)) {
      if (key.startsWith('terminal.integrated.profiles.')) {
        const existing = merged[key] || {};
        merged[key] = { ...existing };
        // Mescla perfis individuais
        for (const [name, profile] of Object.entries(newProfileSet)) {
          merged[key][name] = profile;
        }
      } else {
        merged[key] = newProfileSet;
      }
    }
  } else {
    // Modo backward compat: apenas os perfis, assume windows
    const profilesKey = 'terminal.integrated.profiles.windows';
    const existing = merged[profilesKey] || {};
    merged[profilesKey] = { ...existing, ...newProfiles };
  }

  return merged;
}

/**
 * Mescla keybindings, sobrescrevendo entradas com a mesma `key`.
 * @param {Array<object>} current - Keybindings atuais
 * @param {Array<object>} newBindings - Novos keybindings
 * @param {MergeOptions} [opts]
 * @returns {Array<object>} Keybindings mesclados
 */
export function mergeKeybindings(current, newBindings, _opts = {}) {
  const map = new Map((current || []).map(b => [b.key, b]));

  for (const b of newBindings) {
    map.set(b.key, b);
  }

  // Ordena por key para estabilidade
  return Array.from(map.values()).sort((a, b) => a.key.localeCompare(b.key));
}

// ============================================================================
// LAYER 6: I/O (leitura/escrita com rollback)
// ============================================================================

/**
 * Resultado de leitura de arquivo JSON.
 * @typedef {object} ReadJsonResult
 * @property {object|Array} data - Dados parseados
 * @property {boolean} existed - Arquivo já existia
 * @property {string} [rawContent] - Conteúdo bruto (útil para diff)
 */

/**
 * Lê um arquivo JSON do VS Code de forma tolerante.
 * @param {string} path - Caminho do arquivo
 * @returns {ReadJsonResult}
 * @throws {Error} Se JSON for inválido e arquivo existir
 */
export function readVsCodeJson(path) {
  if (!existsSync(path)) {
    return { data: {}, existed: false, rawContent: '' };
  }

  try {
    const rawContent = readFileSync(path, 'utf8');
    return {
      data: JSON.parse(rawContent),
      existed: true,
      rawContent,
    };
  } catch (e) {
    throw new Error(`JSON inválido em ${path}: ${e.message}`);
  }
}

/**
 * Cria backup de arquivo antes de modificar.
 * @param {string} path - Caminho do arquivo original
 * @returns {string | undefined} Caminho do backup criado
 */
export function createBackup(path) {
  if (!existsSync(path)) return undefined;

  const backupDir = nodePath.join(tmpdir(), 'vscode-profiles-backup');
  mkdirSync(backupDir, { recursive: true });

  const timestamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, -5);
  const backupPath = nodePath.join(backupDir, `${nodePath.basename(path)}.${timestamp}.bak`);

  try {
    copyFileSync(path, backupPath);
    return backupPath;
  } catch {
    return undefined;
  }
}

/**
 * Copia arquivo de forma síncrona (compatibilidade Node <16.7).
 * @param {string} src - Origem
 * @param {string} dest - Destino
 */
function copyFileSync(src, dest) {
  const content = readFileSync(src, 'utf8');
  writeFileSync(dest, content, 'utf8');
}

/**
 * Escreve arquivo JSON de forma atômica (write para temp + rename).
 * @param {string} path - Caminho do arquivo
 * @param {object|Array} data - Dados a escrever
 * @param {boolean} [withBackup] - Criar backup antes (default: true)
 * @returns {{ written: boolean, backupPath?: string }}
 */
export function writeVsCodeJson(path, data, withBackup = true) {
  mkdirSync(nodePath.dirname(path), { recursive: true });

  let backupPath;
  if (withBackup) {
    backupPath = createBackup(path);
  }

  const content = JSON.stringify(data, null, 2) + '\n';
  const tmpPath = `${path}.${process.pid}.tmp`;

  try {
    writeFileSync(tmpPath, content, 'utf8');
    renameSync(tmpPath, path);
    return { written: true, backupPath };
  } catch (e) {
    // Rollback em caso de erro
    if (backupPath && existsSync(backupPath)) {
      try { copyFileSync(backupPath, path); } catch { /* rollback best-effort */ }
    }
    throw new Error(`Falha ao escrever ${path}: ${e.message}`);
  } finally {
    // Limpa tmp se ainda existir
    if (existsSync(tmpPath)) {
      try { writeFileSync(tmpPath, ''); } catch { /* cleanup best-effort */ }
    }
  }
}

/**
 * Calcula diff entre dois objetos JSON (útil para preview).
 * @param {object|Array} before - Estado anterior
 * @param {object|Array} after - Estado posterior
 * @returns {{ added: string[], removed: string[], changed: string[] }}
 */
export function calculateJsonDiff(before, after) {
  const added = [];
  const removed = [];
  const changed = [];

  const traverse = (a, b, path = '') => {
    if (Array.isArray(a) && Array.isArray(b)) {
      // Diff de array (keybindings)
      const aKeys = new Set(a.map(i => i.key || JSON.stringify(i)));
      const bKeys = new Set(b.map(i => i.key || JSON.stringify(i)));

      for (const key of bKeys) {
        if (!aKeys.has(key)) added.push(`${path}[${key}]`);
      }
      for (const key of aKeys) {
        if (!bKeys.has(key)) removed.push(`${path}[${key}]`);
      }
    } else if (typeof a === 'object' && typeof b === 'object' && a !== null && b !== null) {
      const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
      for (const key of keys) {
        const newPath = path ? `${path}.${key}` : key;
        if (!(key in a)) {
          added.push(newPath);
        } else if (!(key in b)) {
          removed.push(newPath);
        } else if (JSON.stringify(a[key]) !== JSON.stringify(b[key])) {
          changed.push(newPath);
        }
      }
    }
  };

  traverse(before, after);
  return { added, removed, changed };
}

// ============================================================================
// LAYER 7: Provisionamento (orquestração completa)
// ============================================================================

/**
 * Opções de provisionamento.
 * @typedef {object} ProvisionOptions
 * @property {string} [appData] - Diretório AppData customizado
 * @property {string} [vscode] - 'stable' ou 'insiders' (default: 'stable')
 * @property {boolean} [dryRun] - Não escrever arquivos (default: false)
 * @property {boolean} [withBackup] - Criar backup (default: true)
 * @property {BuildProfilesOptions} [profiles] - Opções de perfis
 * @property {BuildBindingsOptions} [bindings] - Opções de keybindings
 */

/**
 * Resultado do provisionamento.
 * @typedef {object} ProvisionResult
 * @property {boolean} ok - Sucesso da operação
 * @property {string} settingsPath - Caminho do settings.json
 * @property {string} keybindingsPath - Caminho do keybindings.json
 * @property {string[]} profilesAdded - Nomes dos perfis adicionados
 * @property {string[]} bindingsAdded - Keys dos bindings adicionados
 * @property {boolean} wrote - Se escreveu arquivos
 * @property {string} [backupSettingsPath] - Caminho do backup do settings
 * @property {string} [backupKeybindingsPath] - Caminho do backup dos keybindings
 * @property {object} [diff] - Diff das mudanças
 * @property {string} [error] - Mensagem de erro (se !ok)
 */

/**
 * Provisiona perfis e atalhos do VS Code para multi-provider.
 * @param {string[]} providerIds - IDs dos providers ativos
 * @param {ProvisionOptions} [opts]
 * @returns {ProvisionResult}
 */
export function provisionVsCodeProfiles(providerIds, opts = {}) {
  try {
    const {
      appData,
      vscode = 'stable',
      dryRun = false,
      withBackup = true,
      profiles = {},
      bindings = {},
    } = opts;

    const { settingsPath, keybindingsPath } = resolveVsCodePaths({ appData, vscode });

    // Constrói perfis e bindings
    const newProfiles = buildTerminalProfiles(providerIds, profiles);
    const newBindings = buildKeybindings(providerIds, bindings);

    // Lê estado atual
    const currentSettings = readVsCodeJson(settingsPath);
    const currentKeybindings = readVsCodeJson(keybindingsPath);
    const keybindingsArray = Array.isArray(currentKeybindings.data)
      ? currentKeybindings.data
      : [];

    // Mescla
    const mergedSettings = mergeVsCodeSettings(currentSettings.data, newProfiles);
    const mergedKeybindings = mergeKeybindings(keybindingsArray, newBindings);

    // Coleta metadados (buildTerminalProfiles retorna os perfis diretamente)
    const profilesAdded = Object.keys(newProfiles);
    const bindingsAdded = newBindings.map(b => b.key);
    const diff = calculateJsonDiff(currentSettings.data, mergedSettings);

    // Escreve (se não dry-run)
    let backupSettingsPath, backupKeybindingsPath;
    if (!dryRun) {
      const settingsResult = writeVsCodeJson(settingsPath, mergedSettings, withBackup);
      const keybindingsResult = writeVsCodeJson(keybindingsPath, mergedKeybindings, withBackup);
      backupSettingsPath = settingsResult.backupPath;
      backupKeybindingsPath = keybindingsResult.backupPath;
    }

    return {
      ok: true,
      settingsPath,
      keybindingsPath,
      profilesAdded,
      bindingsAdded,
      wrote: !dryRun && (profilesAdded.length > 0 || bindingsAdded.length > 0),
      backupSettingsPath,
      backupKeybindingsPath,
      diff,
    };
  } catch (e) {
    return {
      ok: false,
      error: e.message,
      settingsPath: '',
      keybindingsPath: '',
      profilesAdded: [],
      bindingsAdded: [],
      wrote: false,
    };
  }
}

// ============================================================================
// LAYER 8: Utilitários (help, validate, rollback)
// ============================================================================

/**
 * Valida se os perfis podem ser criados sem erros.
 * @param {string[]} providerIds
 * @returns {Promise<{ valid: boolean, errors: string[] }>}
 */
export async function validateProviders(providerIds) {
  const errors = [];

  try {
    detectBashPath();
  } catch (e) {
    errors.push(e.message);
  }

  for (const id of providerIds) {
    try {
      providerFunctionName(id);
      profileName(id);
    } catch (e) {
      errors.push(`Provider inválido "${id}": ${e.message}`);
    }
  }

  return { valid: errors.length === 0, errors };
}

/**
 * Retorna documentação de uso para help.
 * @returns {string}
 */
export function getHelpText() {
  return `
VS Code Profiles — Provisionamento de perfis e atalhos multi-provider

Keybindings:
  - ctrl+shift+1..N: Abre terminal do provider correspondente (com split)
  - ctrl+shift+alt+e: Move terminal para o editor (manual)

Profiles:
  - (Anthropic): Claude Code oficial
  - (Kimi): Kimi Code
  - (Z.AI): Z.AI
  - (Custom): Provider customizado

Esquemas de modificadores:
  - two-key: ctrl+shift (padrão)
  - three-key: ctrl+shift+alt (legado)

Options:
  - modifierScheme: 'two-key' | 'three-key'
  - withSplit: true | false
  - location: 'panel' | 'editor'

Exemplo:
  provisionVsCodeProfiles(['anthropic', 'kimi-code'], {
    bindings: { modifierScheme: 'two-key', withSplit: true },
    profiles: { withResume: true }
  })
`.trim();
}
