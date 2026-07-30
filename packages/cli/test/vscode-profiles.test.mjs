/**
 * test/vscode-profiles.test.mjs — lib/vscode-profiles.mjs v2.0
 *
 * Cobre a geração de perfis de terminal e keybindings do VS Code a partir do
 * registry de providers, e os merges idempotentes em settings/keybindings.
 *
 * ATUALIZADO 2026-07-30: Reflete v2.0 multi-plataforma com API expandida.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fsSync from 'node:fs';
import os from 'node:os';
import nodePath from 'node:path';

import {
  providerLabel,
  profileName,
  profileCommand,
  buildTerminalProfiles,
  buildKeybindings,
  mergeVsCodeSettings,
  mergeKeybindings,
  resolveVsCodePaths,
  provisionVsCodeProfiles,
  detectPlatform,
  detectBashPath,
} from '../src/lib/vscode-profiles.mjs';

function tmpDir(prefix) {
  return fsSync.realpathSync(fsSync.mkdtempSync(nodePath.join(os.tmpdir(), prefix)));
}

test('providerLabel capitaliza ids conhecidos', () => {
  assert.equal(providerLabel('anthropic'), 'Anthropic');
  assert.equal(providerLabel('kimi-code'), 'Kimi');
  assert.equal(providerLabel('zai'), 'Z.AI');
  assert.equal(providerLabel('meu-provider'), 'Meu-provider');
});

test('profileName gera nome curto (formato config real)', () => {
  assert.equal(profileName('zai'), '(Z.AI)');
  assert.equal(profileName('kimi-code'), '(Kimi)');
  assert.equal(profileName('anthropic'), '(Anthropic)');
});

test('profileCommand gera chamada com --continue embutido', () => {
  assert.equal(profileCommand('zai'), 'claude-z --continue || claude-z; exec bash -i');
  assert.equal(profileCommand('anthropic', { withResume: false }), 'claude-claude; exec bash -i');
});

test('detectPlatform detecta plataforma corretamente', () => {
  const platform = detectPlatform();
  assert.ok(['windows', 'darwin', 'linux'].includes(platform));
});

test('detectBashPath encontra bash ou lança erro', () => {
  const platform = detectPlatform();
  if (platform === 'windows') {
    const path = detectBashPath();
    assert.ok(path.includes('bash.exe'));
    assert.ok(fsSync.existsSync(path));
  } else {
    assert.equal(detectBashPath(), '/bin/bash');
  }
});

test('buildTerminalProfiles gera perfis com --continue embutido', () => {
  const profiles = buildTerminalProfiles(['anthropic', 'zai']);
  assert.ok('(Anthropic)' in profiles);
  assert.ok('(Z.AI)' in profiles);
  assert.ok('(Resume Anthropic)' in profiles === false);
  assert.ok('(Resume Z.AI)' in profiles === false);

  const z = profiles['(Z.AI)'];
  assert.ok(z.path.includes('bash'));
  assert.equal(z.icon, 'zap');
  assert.equal(z.overrideName, true);
  assert.ok(z.args.includes('claude-z --continue || claude-z; exec bash -i'));
});

test('buildTerminalProfiles com withPlatformKey retorna estrutura completa', () => {
  const result = buildTerminalProfiles(['zai'], { withPlatformKey: true });
  const platform = detectPlatform();
  const profilesKey = platform === 'windows'
    ? 'terminal.integrated.profiles.windows'
    : (platform === 'darwin'
      ? 'terminal.integrated.profiles.osx'
      : 'terminal.integrated.profiles.linux');

  assert.ok(profilesKey in result);
  assert.ok('(Z.AI)' in result[profilesKey]);
});

test('buildKeybindings gera atalhos de 2 teclas com runCommands (default sem manual)', () => {
  const bindings = buildKeybindings(['anthropic', 'zai']);
  assert.equal(bindings.length, 2);

  assert.equal(bindings[0].key, 'ctrl+shift+1');
  assert.equal(bindings[0].command, 'runCommands');
  assert.equal(bindings[0].args.commands[0].command, 'workbench.action.terminal.newWithProfile');
  assert.equal(bindings[0].args.commands[0].args.profileName, '(Anthropic)');
  assert.equal(bindings[0].args.commands[0].args.location, 'panel');
  assert.equal(bindings[0].args.commands[1], 'workbench.action.terminal.moveToEditor');
  assert.equal(bindings[0].args.commands[2], 'workbench.action.moveEditorToRightGroup');

  assert.equal(bindings[1].key, 'ctrl+shift+2');
  assert.equal(bindings[1].args.commands[0].args.profileName, '(Z.AI)');
});

test('buildKeybindings com modifierScheme three-key', () => {
  const bindings = buildKeybindings(['zai'], { modifierScheme: 'three-key' });
  assert.equal(bindings[0].key, 'ctrl+shift+alt+1');
});

test('buildKeybindings com withSplit=false mantem moveToEditor (panel→editor)', () => {
  const bindings = buildKeybindings(['zai'], { withSplit: false });
  assert.equal(bindings[0].key, 'ctrl+shift+1');
  // location='panel' SEMPRE adiciona moveToEditor (sem split)
  assert.equal(bindings[0].command, 'runCommands');
  assert.equal(bindings[0].args.commands[0].command, 'workbench.action.terminal.newWithProfile');
  assert.equal(bindings[0].args.commands[0].args.location, 'panel');
  assert.equal(bindings[0].args.commands[1], 'workbench.action.terminal.moveToEditor');
  // Sem split = sem moveEditorToRightGroup
  assert.equal(bindings[0].args.commands.length, 2);
});

test('buildKeybindings com location=editor e withSplit=false usa comando direto', () => {
  const bindings = buildKeybindings(['zai'], { location: 'editor', withSplit: false });
  assert.equal(bindings[0].key, 'ctrl+shift+1');
  // location='editor' + withSplit=false = comando direto, sem runCommands
  assert.equal(bindings[0].command, 'workbench.action.terminal.newWithProfile');
  assert.equal(bindings[0].args.location, 'editor');
});

test('buildKeybindings com withManualMove=true adiciona binding manual', () => {
  const bindings = buildKeybindings(['zai'], { withManualMove: true });
  assert.equal(bindings.length, 2);
  assert.ok(bindings.some(b => b.key === 'ctrl+shift+alt+e'));
});

test('mergeVsCodeSettings preserva profiles do usuario e sobrescreve os gerenciados', () => {
  const current = {
    'terminal.integrated.profiles.windows': {
      'Meu Perfil': { path: 'bash.exe' },
      '(Z.AI)': { path: 'antigo' },
    },
  };
  const profiles = buildTerminalProfiles(['zai']);
  const merged = mergeVsCodeSettings(current, profiles);
  assert.equal(merged['terminal.integrated.profiles.windows']['Meu Perfil'].path, 'bash.exe');
  assert.equal(
    merged['terminal.integrated.profiles.windows']['(Z.AI)'].path,
    profiles['(Z.AI)'].path,
  );
});

test('mergeKeybindings sobrescreve chaves iguais e preserva outras', () => {
  const current = [
    { key: 'ctrl+shift+1', command: 'antigo' },
    { key: 'ctrl+a', command: 'selecionar' },
  ];
  const merged = mergeKeybindings(current, buildKeybindings(['zai'], { withManualMove: false }));
  const byKey = Object.fromEntries(merged.map(b => [b.key, b]));
  assert.equal(byKey['ctrl+shift+1'].command, 'runCommands');
  assert.equal(byKey['ctrl+shift+1'].args.commands[0].args.profileName, '(Z.AI)');
  assert.equal(byKey['ctrl+a'].command, 'selecionar');
});

test('resolveVsCodePaths usa APPDATA ou fallback homedir', () => {
  const withAppData = resolveVsCodePaths({ appData: 'C:\\AppData' });
  assert.ok(withAppData.settingsPath.includes('User\\settings.json'));
  assert.ok(withAppData.keybindingsPath.includes('User\\keybindings.json'));

  const fallback = resolveVsCodePaths({ appData: undefined });
  assert.ok(fallback.settingsPath.includes('User\\settings.json'));
});

test('provisionVsCodeProfiles escreve settings e keybindings', () => {
  const dir = tmpDir('vscode-prof-');
  try {
    const r = provisionVsCodeProfiles(['zai'], { appData: dir, dryRun: false });
    assert.ok(fsSync.existsSync(r.settingsPath));
    assert.ok(fsSync.existsSync(r.keybindingsPath));

    const settings = JSON.parse(fsSync.readFileSync(r.settingsPath, 'utf8'));
    const platform = detectPlatform();
    const profilesKey = platform === 'windows'
      ? 'terminal.integrated.profiles.windows'
      : (platform === 'darwin' ? 'terminal.integrated.profiles.osx' : 'terminal.integrated.profiles.linux');

    assert.ok('(Z.AI)' in settings[profilesKey]);

    const keybindings = JSON.parse(fsSync.readFileSync(r.keybindingsPath, 'utf8'));
    assert.ok(keybindings.some(b => b.key === 'ctrl+shift+1'));
    assert.ok(r.profilesAdded.includes('(Z.AI)'));
    assert.ok(r.bindingsAdded.includes('ctrl+shift+1'));
  } finally {
    fsSync.rmSync(dir, { recursive: true, force: true });
  }
});

test('provisionVsCodeProfiles dry-run nao escreve', () => {
  const dir = tmpDir('vscode-dry-');
  try {
    const r = provisionVsCodeProfiles(['zai'], { appData: dir, dryRun: true });
    assert.equal(fsSync.existsSync(r.settingsPath), false);
    assert.equal(fsSync.existsSync(r.keybindingsPath), false);
    assert.equal(r.wrote, false);
  } finally {
    fsSync.rmSync(dir, { recursive: true, force: true });
  }
});

test('provisionVsCodeProfiles e idempotente em arquivos existentes', () => {
  const dir = tmpDir('vscode-idem-');
  try {
    provisionVsCodeProfiles(['zai'], { appData: dir });
    const settingsBefore = fsSync.readFileSync(
      nodePath.join(dir, detectPlatform() === 'windows' ? 'Code' : 'Code', 'User', 'settings.json'),
      'utf8'
    );
    const keybindingsBefore = fsSync.readFileSync(
      nodePath.join(dir, detectPlatform() === 'windows' ? 'Code' : 'Code', 'User', 'keybindings.json'),
      'utf8'
    );

    provisionVsCodeProfiles(['zai'], { appData: dir });
    const settingsAfter = fsSync.readFileSync(
      nodePath.join(dir, detectPlatform() === 'windows' ? 'Code' : 'Code', 'User', 'settings.json'),
      'utf8'
    );
    const keybindingsAfter = fsSync.readFileSync(
      nodePath.join(dir, detectPlatform() === 'windows' ? 'Code' : 'Code', 'User', 'keybindings.json'),
      'utf8'
    );

    assert.equal(settingsBefore, settingsAfter);
    assert.equal(keybindingsBefore, keybindingsAfter);
  } finally {
    fsSync.rmSync(dir, { recursive: true, force: true });
  }
});
