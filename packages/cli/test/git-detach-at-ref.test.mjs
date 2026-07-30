/**
 * Testes de detachAtRef (lib/git.mjs) — dança compartilhada entre
 * `agent sync detach` e o pós-merge de `github sync done` (modelo master-fixo).
 * Rodar: node --test packages/cli/test/git-detach-at-ref.test.mjs
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fsSync from 'node:fs';
import os from 'node:os';
import nodePath from 'node:path';

import { git, detachAtRef } from '../src/lib/git.mjs';

function tmpDir(prefix) {
  return fsSync.mkdtempSync(nodePath.join(os.tmpdir(), prefix));
}
function initRepo(dir) {
  git(['init', '-q'], { cwd: dir });
  git(['config', 'user.email', 'test@example.com'], { cwd: dir });
  git(['config', 'user.name', 'Test'], { cwd: dir });
  git(['config', 'commit.gpgsign', 'false'], { cwd: dir });
}
function commit(dir, file, content, msg) {
  fsSync.writeFileSync(nodePath.join(dir, file), content, 'utf8');
  git(['add', file], { cwd: dir });
  git(['commit', '-q', '-m', msg], { cwd: dir });
}
const isDetached = (root) => !git(['symbolic-ref', '-q', 'HEAD'], { cwd: root, allowFail: true }).ok;

test('detachAtRef: attached em ref → detacha no mesmo topo (sem remoteRef)', () => {
  const root = tmpDir('detach-ref-attached-');
  try {
    initRepo(root);
    git(['checkout', '-q', '-b', 'master'], { cwd: root });
    commit(root, 'a.txt', 'hello', 'init');
    const masterSha = git(['rev-parse', 'master'], { cwd: root }).stdout;

    assert.equal(isDetached(root), false);
    const r = detachAtRef(root, 'master');
    assert.equal(r.ok, true);
    assert.equal(r.sha, masterSha);
    assert.equal(isDetached(root), true);
    // O ref master continua existindo (só não está checked-out).
    assert.ok(git(['show-ref', '--verify', '--quiet', 'refs/heads/master'], { cwd: root, allowFail: true }).ok);
  } finally {
    fsSync.rmSync(root, { recursive: true, force: true });
  }
});

test('detachAtRef: attached numa branch DIFERENTE de ref → detacha no topo de ref', () => {
  const root = tmpDir('detach-ref-otherbranch-');
  try {
    initRepo(root);
    git(['checkout', '-q', '-b', 'master'], { cwd: root });
    commit(root, 'a.txt', 'hello', 'init');
    const masterSha = git(['rev-parse', 'master'], { cwd: root }).stdout;
    git(['checkout', '-q', '-b', 'feat/x'], { cwd: root });
    commit(root, 'b.txt', 'feature', 'feat');

    const r = detachAtRef(root, 'master');
    assert.equal(r.ok, true);
    assert.equal(r.sha, masterSha);
    assert.equal(isDetached(root), true);
    assert.equal(git(['rev-parse', 'HEAD'], { cwd: root }).stdout, masterSha);
  } finally {
    fsSync.rmSync(root, { recursive: true, force: true });
  }
});

test('detachAtRef: com remoteRef, avança o ref local sem precisar anexar nele (cenário sync done)', () => {
  const bareDir = tmpDir('detach-ref-bare-');
  const localDir = tmpDir('detach-ref-local-');
  try {
    // "remoto" bare
    git(['init', '-q', '--bare'], { cwd: bareDir });

    // clone local, primeiro commit, push
    initRepo(localDir);
    git(['checkout', '-q', '-b', 'master'], { cwd: localDir });
    commit(localDir, 'a.txt', 'hello', 'init');
    git(['remote', 'add', 'origin', bareDir], { cwd: localDir });
    git(['push', '-q', '-u', 'origin', 'master'], { cwd: localDir });

    // dir principal detached no topo atual (estado normal do modelo master-fixo)
    const oldSha = git(['rev-parse', 'master'], { cwd: localDir }).stdout;
    detachAtRef(localDir, 'master');
    assert.equal(isDetached(localDir), true);

    // simula um segundo "agente" avançando o remoto (merge de PR em outra worktree)
    const otherClone = tmpDir('detach-ref-otherclone-');
    git(['clone', '-q', bareDir, otherClone], {});
    git(['config', 'user.email', 'test@example.com'], { cwd: otherClone });
    git(['config', 'user.name', 'Test'], { cwd: otherClone });
    git(['config', 'commit.gpgsign', 'false'], { cwd: otherClone });
    commit(otherClone, 'c.txt', 'merged pr', 'merge pr');
    git(['push', '-q', 'origin', 'master'], { cwd: otherClone });
    const newSha = git(['rev-parse', 'master'], { cwd: otherClone }).stdout;
    assert.notEqual(newSha, oldSha);
    fsSync.rmSync(otherClone, { recursive: true, force: true });

    // fetch (como done.mjs faz antes de chamar detachAtRef)
    git(['fetch', 'origin', 'master'], { cwd: localDir });

    const r = detachAtRef(localDir, 'master', { remoteRef: 'origin/master' });
    assert.equal(r.ok, true);
    assert.equal(r.sha, newSha);
    assert.equal(isDetached(localDir), true, 'continua detached, nunca anexa em master');
    // ref local master também avançou (não fica stale) — outras worktrees/detach
    // subsequentes enxergam o novo topo sem depender de origin/master direto.
    assert.equal(git(['rev-parse', 'master'], { cwd: localDir }).stdout, newSha);
  } finally {
    fsSync.rmSync(bareDir, { recursive: true, force: true });
    fsSync.rmSync(localDir, { recursive: true, force: true });
  }
});

test('detachAtRef: remoteRef que NÃO é fast-forward (ref local à frente) → recusa e preserva o commit local', () => {
  // Reproduz o cenário real do review c1 (PR #265): `agent sync merge` avança
  // `refs/heads/master` localmente via update-ref, SEM push (é puramente
  // local — CLAUDE.md: "Merge é local, sem remoto"). Se em seguida `sync done`
  // chamar detachAtRef com remoteRef=origin/master (que ainda está atrás),
  // NÃO pode sobrescrever o ref local e descartar esse commit.
  const bareDir = tmpDir('detach-ref-ff-bare-');
  const localDir = tmpDir('detach-ref-ff-local-');
  try {
    git(['init', '-q', '--bare'], { cwd: bareDir });

    initRepo(localDir);
    git(['checkout', '-q', '-b', 'master'], { cwd: localDir });
    commit(localDir, 'a.txt', 'hello', 'init');
    git(['remote', 'add', 'origin', bareDir], { cwd: localDir });
    git(['push', '-q', '-u', 'origin', 'master'], { cwd: localDir });

    // Commit LOCAL-only em master (simula agent sync merge via update-ref) —
    // nunca pushado. origin/master fica intocado, atrás deste commit.
    detachAtRef(localDir, 'master'); // detached primeiro (senão o commit ia pra branch atual mesmo)
    git(['checkout', '-q', 'master'], { cwd: localDir });
    commit(localDir, 'local-only.txt', 'integracao local', 'chore: integracao local (nunca pushada)');
    const localOnlySha = git(['rev-parse', 'master'], { cwd: localDir }).stdout;
    git(['fetch', 'origin', 'master'], { cwd: localDir });
    const staleOriginSha = git(['rev-parse', 'origin/master'], { cwd: localDir }).stdout;
    assert.notEqual(localOnlySha, staleOriginSha, 'sanity: local está à frente do origin (não fast-forward pra frente)');

    const r = detachAtRef(localDir, 'master', { remoteRef: 'origin/master' });

    assert.equal(r.ok, false, 'deve recusar — remoteRef não é descendente do ref local');
    assert.match(r.stderr, /fast-forward/i);
    // O ponto central do bug: o ref local NUNCA pode ser sobrescrito/perdido.
    assert.equal(
      git(['rev-parse', 'master'], { cwd: localDir }).stdout,
      localOnlySha,
      'commit local-only precisa sobreviver — branch -f NÃO pode ter rodado',
    );
  } finally {
    fsSync.rmSync(bareDir, { recursive: true, force: true });
    fsSync.rmSync(localDir, { recursive: true, force: true });
  }
});

test('detachAtRef: falha graciosamente (ok:false) se o checkout final falhar', () => {
  const root = tmpDir('detach-ref-fail-');
  try {
    initRepo(root);
    git(['checkout', '-q', '-b', 'master'], { cwd: root });
    commit(root, 'a.txt', 'hello', 'init');

    const r = detachAtRef(root, 'ref-que-nao-existe');
    assert.equal(r.ok, false);
    assert.ok(r.stderr);
  } finally {
    fsSync.rmSync(root, { recursive: true, force: true });
  }
});
