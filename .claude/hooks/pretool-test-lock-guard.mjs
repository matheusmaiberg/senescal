#!/usr/bin/env node
/**
 * pretool-test-lock-guard.mjs — PreToolUse hook que bloqueia edição de arquivos de teste
 * quando há test-lock ativo (issue teve fase TDD com test-author).
 *
 * Invariante: fail-open. Bug no guard nunca bloqueia trabalho legítimo.
 *
 * Lógica:
 * 1. Extrai número da issue do nome da branch (fix/issue-<N>, feat/issue-<N>, etc.)
 * 2. Roda `prismanage github check test-lock <N> --json`
 * 3. Se test-lock ativo E o arquivo sendo editado é *.test.* → deny
 */

import fs from 'node:fs';
import { spawnSync } from 'node:child_process';
import { parseCommand } from './lib/command-verbs.mjs';

const TEST_FILE_RE = /(?:\.test\.(?:m?[jt]sx?|ts)|__tests__\/|\/__tests__\/|\.spec\.(?:m?[jt]sx?|ts))$/;

function extractIssueNumberFromBranch(branch) {
  // fix/issue-318, feat/issue-320, refactor/issue-327, etc.
  const match = branch.match(/\/issue-(\d+)/);
  return match ? match[1] : null;
}

function getCurrentBranch() {
  try {
    const result = spawnSync('git', ['rev-parse', '--abbrev-ref', 'HEAD'], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    });
    return result.status === 0 ? result.stdout.trim() : null;
  } catch {
    return null;
  }
}

function checkTestLock(issueNumber) {
  try {
    const result = spawnSync(
      'prismanage',
      ['github', 'check', 'test-lock', issueNumber, '--json'],
      {
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'pipe'],
        timeout: 10000, // 10s timeout
      }
    );
    if (result.status !== 0) return null; // fail-open
    const output = JSON.parse(result.stdout);
    return output; // { has_test_lock: true/false, sha: "...", test_files_touched: [...] }
  } catch {
    return null; // fail-open
  }
}

function extractTargetFile(toolInput) {
  // Edit tool: { file_path: "..." }
  // Write tool: { file_path: "..." }
  if (toolInput && typeof toolInput === 'object') {
    return toolInput.file_path || null;
  }
  return null;
}

function main() {
  try {
    const input = JSON.parse(fs.readFileSync(0, 'utf8'));
    const { tool_name, tool_input } = input;

    // Só roda em Edit/Write
    if (tool_name !== 'Edit' && tool_name !== 'Write') {
      process.exit(0);
    }

    const targetFile = extractTargetFile(tool_input);
    if (!targetFile || !TEST_FILE_RE.test(targetFile)) {
      process.exit(0); // não é arquivo de teste
    }

    // Resolve branch atual
    const branch = getCurrentBranch();
    if (!branch) {
      process.exit(0); // fail-open
    }

    // Extrai número da issue
    const issueNumber = extractIssueNumberFromBranch(branch);
    if (!issueNumber) {
      process.exit(0); // não é branch de issue
    }

    // Verifica test-lock
    const testLockResult = checkTestLock(issueNumber);
    if (!testLockResult || !testLockResult.has_test_lock) {
      process.exit(0); // sem test-lock, permite
    }

    // Test-lock ativo + editando arquivo de teste → DENY
    const reason = `TEST-LOCK VIOLATION: A issue #${issueNumber} tem fase TDD ativa (test-lock: ${testLockResult.sha?.substring(0, 7) || 'desconhecido'}). ` +
      `Arquivo de teste "${targetFile}" NÃO pode ser editado após o test-author commitar os testes. ` +
      `Se o teste parece incorreto, PARE e registre no diário: prismanage github sync journal ${issueNumber} --stage implementing --text "teste X parece incorreto" --actor implementor`;

    process.stdout.write(JSON.stringify({
      permissionDecision: 'deny',
      reason,
    }));
    process.exit(0);
  } catch {
    // fail-open: bug no guard nunca bloqueia trabalho legítimo
    process.exit(0);
  }
}

main();
