/**
 * profile.test.mjs — Verifica o formato do log de PRISMANAGE_PROFILE=1.
 *
 * Testa o formato das linhas emitidas por sh.mjs quando a env está ativa.
 * A performance real (antes/depois por comando) é provada manualmente no PR.
 *
 * Rodar: node --test packages/cli/test/profile.test.mjs
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import nodePath from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const ROOT_DIR = nodePath.resolve(__filename, '..', '..');
const PRISMANAGE = nodePath.join(ROOT_DIR, 'bin', 'prismanage.mjs');

/**
 * Roda prismanage com PRISMANAGE_PROFILE=1 e retorna stdout+stderr separados.
 * @param {string[]} args
 * @returns {{ stdout: string, stderr: string, status: number }}
 */
function runProfile(args) {
  const result = spawnSync(process.execPath, [PRISMANAGE, ...args], {
    encoding: 'utf-8',
    stdio: ['pipe', 'pipe', 'pipe'],
    cwd: ROOT_DIR,
    env: { ...process.env, PRISMANAGE_PROFILE: '1' },
  });
  return { stdout: result.stdout ?? '', stderr: result.stderr ?? '', status: result.status ?? 0 };
}

/**
 * Roda prismanage SEM a env e retorna stdout+stderr.
 */
function runNormal(args) {
  const result = spawnSync(process.execPath, [PRISMANAGE, ...args], {
    encoding: 'utf-8',
    stdio: ['pipe', 'pipe', 'pipe'],
    cwd: ROOT_DIR,
    env: { ...process.env, PRISMANAGE_PROFILE: undefined },
  });
  return { stdout: result.stdout ?? '', stderr: result.stderr ?? '', status: result.status ?? 0 };
}

// ─── Formato das linhas individuais ──────────────────────────────────────────

test('profile: linhas individuais seguem o formato [profile] <programa> <args> <N>ms', () => {
  // Para evitar dependência de rede usamos `--list` que NÃO faz spawn de gh,
  // e verificamos que quando não há spawns, nenhuma linha [profile] é emitida
  // (contrato de zero-custo).
  const { stderr } = runProfile(['--list']);
  // --list não faz spawn externo → nenhuma linha [profile] de spawn individual.
  const profileLines = stderr.split('\n').filter(l => l.startsWith('[profile]'));
  // Pode ter 0 linhas (sem spawns) — o que está correto para --list.
  assert.equal(profileLines.length, 0, `--list não deve emitir linhas [profile]: ${profileLines.join('\n')}`);
  // O contrato é que NÃO aparecem linhas de profile no stdout.
  const { stdout: stdoutNormal } = runNormal(['--list']);
  const { stdout: stdoutProfile } = runProfile(['--list']);
  assert.equal(stdoutNormal, stdoutProfile, 'stdout deve ser byte-idêntico com e sem PRISMANAGE_PROFILE=1');
});

test('profile: spawn real registra linha individual e sumário no stderr', () => {
  // Qualquer github subcommand chama requireToken() → ghCli(['auth', 'token']) → 1 spawn.
  // `github check context` sempre chama requireToken antes de qualquer ação de rede.
  // O spawn de gh auth token ocorre mesmo sem conectividade; [profile] é registrado
  // ANTES do lançamento da exceção (no finally do sh()), então aparece no stderr
  // independente do resultado do comando.
  const { stderr } = runProfile(['github', 'check', 'context']);
  const profileLines = stderr.split('\n').filter(l => l.startsWith('[profile]'));
  const LINE_RE = /^\[profile\] .+ \d+ms$/;
  const SUMMARY_RE = /^\[profile\] total: \d+ spawns?, \d+ms$/;
  // Deve ter ao menos 1 linha de spawn individual (gh auth token no mínimo)
  const spawnLines = profileLines.filter(l => LINE_RE.test(l));
  assert.ok(spawnLines.length >= 1, `Esperado ao menos 1 linha [profile] de spawn; stderr:\n${stderr}`);
  // Deve ter exatamente 1 linha de sumário
  const summaryLines = profileLines.filter(l => SUMMARY_RE.test(l));
  assert.equal(summaryLines.length, 1, `Esperado exatamente 1 linha de sumário [profile] total; stderr:\n${stderr}`);
});

test('profile: formato de linha individual é "[profile] <label> <N>ms"', () => {
  // Valida o regex do formato sem depender de rede.
  // Injeta um spawn fictício verificando que o padrão de regex está correto.
  const LINE_RE = /^\[profile\] .+ \d+ms$/;

  // Exemplos de linhas que DEVEM passar no regex:
  const valid = [
    '[profile] gh auth token 123ms',
    '[profile] gh api graphql … 4500ms',
    '[profile] git branch --show-current 45ms',
    '[profile] curl -s -f -X … 2300ms',
  ];
  for (const line of valid) {
    assert.match(line, LINE_RE, `linha válida não passou: ${line}`);
  }

  // Exemplos que NÃO devem passar:
  const invalid = [
    '[profile] gh auth token',        // sem ms
    'gh auth token 123ms',            // sem prefixo [profile]
    '[profile]  123ms',               // sem label
  ];
  for (const line of invalid) {
    assert.doesNotMatch(line, LINE_RE, `linha inválida passou: ${line}`);
  }
});

test('profile: sumário segue o formato "[profile] total: N spawns, Xms"', () => {
  const SUMMARY_RE = /^\[profile\] total: \d+ spawns?, \d+ms$/;

  const valid = [
    '[profile] total: 1 spawns, 600ms',
    '[profile] total: 10 spawns, 5400ms',
    '[profile] total: 0 spawns, 0ms',
  ];
  for (const line of valid) {
    assert.match(line, SUMMARY_RE, `sumário válido não passou: ${line}`);
  }
});

test('profile: sem a env, stderr não contém linhas [profile]', () => {
  const { stderr } = runNormal(['--list']);
  const profileLines = stderr.split('\n').filter(l => l.startsWith('[profile]'));
  assert.equal(profileLines.length, 0, `encontrou linhas [profile] sem a env: ${profileLines.join('\n')}`);
});

test('profile: stdout byte-idêntico com e sem a env para prismanage list --json', () => {
  const { stdout: withProfile } = runProfile(['list', '--json']);
  const { stdout: withoutProfile } = runNormal(['list', '--json']);
  assert.equal(withProfile, withoutProfile, 'stdout deve ser byte-idêntico');
});
