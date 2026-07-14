/**
 * test/vscode-profiles.test.mjs — lib/vscode-profiles.mjs
 *
 * Cobre a geração de perfis de terminal e keybindings do VS Code a partir do
 * registry de providers, e os merges idempotentes em settings/keybindings.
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

test('profileName gera nome canônico normal e resume', () => {
  assert.equal(profileName('zai'), 'Git Bash - Claude (Z.AI)');
  assert.equal(profileName('zai', { resume: true }), 'Git Bash - Claude (Resume Z.AI)');
  assert.equal(profileName('kimi-code'), 'Git Bash - Claude (Kimi)');
});

test('profileCommand gera chamada correta', () => {
  assert.equal(profileCommand('zai'), 'claude-z; exec bash -i');
  assert.equal(profileCommand('zai', { resume: true }), 'claude-z --continue || claude-z; exec bash -i');
});

test('buildTerminalProfiles gera normal + resume por provider', () => {
  const profiles = buildTerminalProfiles(['anthropic', 'zai']);
  assert.ok('Git Bash - Claude (Anthropic)' in profiles);
  assert.ok('Git Bash - Claude (Resume Anthropic)' in profiles);
  assert.ok('Git Bash - Claude (Z.AI)' in profiles);
  assert.ok('Git Bash - Claude (Resume Z.AI)' in profiles);

  const z = profiles['Git Bash - Claude (Z.AI)'];
  assert.equal(z.path, 'C:\\Program Files\\Git\\bin\\bash.exe');
  assert.deepEqual(z.args, ['--login', '-i', '-c', 'claude-z; exec bash -i']);
  assert.equal(z.icon, 'zap');
  assert.equal(z.overrideName, true);
});

test('buildKeybindings gera atalhos normais e resume', () => {
  const bindings = buildKeybindings(['anthropic', 'zai']);
  assert.equal(bindings.length, 4);

  assert.equal(bindings[0].key, 'ctrl+shift+alt+1');
  assert.equal(bindings[0].args.profileName, 'Git Bash - Claude (Anthropic)');

  assert.equal(bindings[1].key, 'ctrl+shift+alt+7');
  assert.equal(bindings[1].args.profileName, 'Git Bash - Claude (Resume Anthropic)');

  assert.equal(bindings[2].key, 'ctrl+shift+alt+2');
  assert.equal(bindings[2].args.profileName, 'Git Bash - Claude (Z.AI)');

  assert.equal(bindings[3].key, 'ctrl+shift+alt+8');
  assert.equal(bindings[3].args.profileName, 'Git Bash - Claude (Resume Z.AI)');
});

test('mergeVsCodeSettings preserva profiles do usuario e sobrescreve os gerenciados', () => {
  const current = {
    'terminal.integrated.profiles.windows': {
      'Meu Perfil': { path: 'bash.exe' },
      'Git Bash - Claude (Z.AI)': { path: 'antigo' },
    },
  };
  const profiles = buildTerminalProfiles(['zai']);
  const merged = mergeVsCodeSettings(current, profiles);
  assert.equal(merged['terminal.integrated.profiles.windows']['Meu Perfil'].path, 'bash.exe');
  assert.equal(
    merged['terminal.integrated.profiles.windows']['Git Bash - Claude (Z.AI)'].path,
    'C:\\Program Files\\Git\\bin\\bash.exe',
  );
});

test('mergeKeybindings sobrescreve chaves iguais e preserva outras', () => {
  const current = [
    { key: 'ctrl+shift+alt+1', command: 'antigo' },
    { key: 'ctrl+a', command: 'selecionar' },
  ];
  const merged = mergeKeybindings(current, buildKeybindings(['zai']));
  const byKey = Object.fromEntries(merged.map(b => [b.key, b]));
  assert.equal(byKey['ctrl+shift+alt+1'].args.profileName, 'Git Bash - Claude (Z.AI)');
  assert.equal(byKey['ctrl+a'].command, 'selecionar');
});

test('resolveVsCodePaths usa APPDATA ou fallback homedir', () => {
  const withAppData = resolveVsCodePaths({ appData: 'C:\\AppData' });
  assert.ok(withAppData.settingsPath.includes('Code\\User\\settings.json'));
  assert.ok(withAppData.keybindingsPath.includes('Code\\User\\keybindings.json'));

  const fallback = resolveVsCodePaths({ appData: undefined });
  assert.ok(fallback.settingsPath.includes('Code\\User\\settings.json'));
});

test('provisionVsCodeProfiles escreve settings e keybindings', () => {
  const dir = tmpDir('vscode-prof-');
  try {
    const r = provisionVsCodeProfiles(['zai'], { appData: dir, dryRun: false });
    assert.ok(fsSync.existsSync(r.settingsPath));
    assert.ok(fsSync.existsSync(r.keybindingsPath));

    const settings = JSON.parse(fsSync.readFileSync(r.settingsPath, 'utf8'));
    assert.ok('Git Bash - Claude (Z.AI)' in settings['terminal.integrated.profiles.windows']);

    const keybindings = JSON.parse(fsSync.readFileSync(r.keybindingsPath, 'utf8'));
    assert.ok(keybindings.some(b => b.key === 'ctrl+shift+alt+1'));
    assert.ok(r.profilesAdded.includes('Git Bash - Claude (Z.AI)'));
    assert.ok(r.bindingsAdded.includes('ctrl+shift+alt+1'));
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
    const settingsBefore = fsSync.readFileSync(nodePath.join(dir, 'Code', 'User', 'settings.json'), 'utf8');
    const keybindingsBefore = fsSync.readFileSync(nodePath.join(dir, 'Code', 'User', 'keybindings.json'), 'utf8');

    provisionVsCodeProfiles(['zai'], { appData: dir });
    const settingsAfter = fsSync.readFileSync(nodePath.join(dir, 'Code', 'User', 'settings.json'), 'utf8');
    const keybindingsAfter = fsSync.readFileSync(nodePath.join(dir, 'Code', 'User', 'keybindings.json'), 'utf8');

    assert.equal(settingsBefore, settingsAfter);
    assert.equal(keybindingsBefore, keybindingsAfter);
  } finally {
    fsSync.rmSync(dir, { recursive: true, force: true });
  }
});
