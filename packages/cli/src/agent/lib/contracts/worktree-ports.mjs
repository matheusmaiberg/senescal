/**
 * agent/lib/contracts/worktree-ports.mjs — Contratos (ports) para git e shell.
 *
 * Ports & adapters (ISP): cada port define APENAS as capacidades que seus
 * consumidores realmente usam. Implementações padrão (adapters) vivem neste
 * mesmo arquivo via `createDefaultGitPort()` / `createDefaultShellPort()`;
 * testes podem injetar mocks que honrem o mesmo contrato.
 *
 * Fonte das assinaturas reais: `lib/git.mjs` (git wrapper, listWorktrees,
 * freshBaseRef) e `node:fs/promises` (ShellPort).
 */

import fsSync from 'node:fs';
import fsPromises from 'node:fs/promises';
import { git, listWorktrees as sharedListWorktrees, freshBaseRef as sharedFreshBaseRef } from '../../../lib/git.mjs';

// ─── GitExecResult ──────────────────────────────────────────────────────────

/**
 * Resultado de uma execução de git (shape canônico).
 * @typedef {Object} GitExecResult
 * @property {boolean} ok       — true se o processo saiu com status 0.
 * @property {string}  stdout   — saída padrão (CRLF normalizado para LF, trim no final).
 * @property {string}  stderr   — saída de erro (trim).
 */

// ─── GitPort ────────────────────────────────────────────────────────────────

/**
 * Porta de git — capacidades segregadas que o domínio `agent` consome.
 *
 * @typedef {Object} GitPort
 *
 * @property {(args: string[], opts?: { cwd?: string, allowFail?: boolean, timeout?: number }) => GitExecResult} exec
 *   Executa `git <args>` via spawnSync (sem shell). Fonte: `lib/git.mjs` → `git()`.
 *
 * @property {(cwd: string) => Array<{ path: string, head?: string, branch?: string, detached?: boolean, bare?: boolean }>} listWorktrees
 *   Parseia `git worktree list --porcelain`. Fonte: `lib/git.mjs` → `listWorktrees()`.
 *
 * @property {(cwd: string, branch: string) => boolean} branchExists
 *   True se `refs/heads/<branch>` existe no repo em `cwd`.
 *
 * @property {(ctx: object, ref: string, opts?: { cwd?: string, force?: boolean, log?: object }) => string} freshBaseRef
 *   Resolve `<remote>/<ref>` quando fetch deu certo; senão `<ref>` local.
 */

// ─── ShellPort ──────────────────────────────────────────────────────────────

/**
 * Porta de sistema de arquivos — capacidades segregadas que o domínio `agent`
 * consome. Todas assíncronas (node:fs/promises).
 *
 * @typedef {Object} ShellPort
 *
 * @property {(filePath: string) => Promise<boolean>} exists
 *   True se o caminho existe (arquivo ou diretório).
 *
 * @property {(dirPath: string, opts?: { recursive?: boolean }) => Promise<void>} mkdir
 *   Cria diretório (recursive: true cria pais ausentes).
 *
 * @property {(src: string, dest: string) => Promise<void>} copyFile
 *   Copia arquivo (sobrescreve destino existente).
 *
 * @property {(filePath: string, encoding?: BufferEncoding) => Promise<string>} readFile
 *   Lê arquivo de texto (default utf-8).
 *
 * @property {(filePath: string, content: string, encoding?: BufferEncoding) => Promise<void>} writeFile
 *   Escreve texto em arquivo (default utf-8). NÃO cria diretórios pais.
 */

// ─── assertGitPort ──────────────────────────────────────────────────────────

/**
 * Valida que `obj` implementa todos os métodos do contrato GitPort.
 * Fail-loud: lança erro descritivo se algum método estiver faltando.
 *
 * @param {unknown} obj — candidato a GitPort
 * @returns {GitPort} — o mesmo objeto (para uso inline)
 * @throws {Error} se qualquer método obrigatório estiver ausente
 */
export function assertGitPort(obj) {
  if (!obj || typeof obj !== 'object') {
    throw new Error('assertGitPort: objeto inválido (null ou não-objeto)');
  }

  const requiredMethods = ['exec', 'listWorktrees', 'branchExists', 'freshBaseRef'];
  const missing = [];

  for (const method of requiredMethods) {
    if (typeof obj[method] !== 'function') {
      missing.push(`método '${method}'`);
    }
  }

  if (missing.length > 0) {
    throw new Error(
      `GitPort incompleto — faltam: ${missing.join(', ')}\n` +
      'Implemente todos os métodos do contrato antes de usar.'
    );
  }

  return obj;
}

// ─── assertShellPort ────────────────────────────────────────────────────────

/**
 * Valida que `obj` implementa todos os métodos do contrato ShellPort.
 * Fail-loud: lança erro descritivo se algum método estiver faltando.
 *
 * @param {unknown} obj — candidato a ShellPort
 * @returns {ShellPort} — o mesmo objeto (para uso inline)
 * @throws {Error} se qualquer método obrigatório estiver ausente
 */
export function assertShellPort(obj) {
  if (!obj || typeof obj !== 'object') {
    throw new Error('assertShellPort: objeto inválido (null ou não-objeto)');
  }

  const requiredMethods = ['exists', 'mkdir', 'copyFile', 'readFile', 'writeFile'];
  const missing = [];

  for (const method of requiredMethods) {
    if (typeof obj[method] !== 'function') {
      missing.push(`método '${method}'`);
    }
  }

  if (missing.length > 0) {
    throw new Error(
      `ShellPort incompleto — faltam: ${missing.join(', ')}\n` +
      'Implemente todos os métodos do contrato antes de usar.'
    );
  }

  return obj;
}

// ─── Adapter: default GitPort ───────────────────────────────────────────────

/**
 * Adapter padrão do GitPort — envolve `git()`, `listWorktrees()` e
 * `freshBaseRef()` de `lib/git.mjs`.
 *
 * `branchExists` é implementado aqui (não existe como função isolada em
 * lib/git.mjs): usa `git show-ref --verify --quiet` com `allowFail: true`,
 * mesma lógica de `agent/lib/worktree.mjs` → `branchExists()`.
 *
 * @returns {GitPort}
 */
export function createDefaultGitPort() {
  return {
    exec(args, opts = {}) {
      const res = git(args, { ...opts, allowFail: true });
      return { ok: res.ok, stdout: res.stdout, stderr: res.stderr };
    },

    listWorktrees(cwd) {
      return sharedListWorktrees(cwd);
    },

    branchExists(cwd, branch) {
      return git(['show-ref', '--verify', '--quiet', `refs/heads/${branch}`], {
        cwd,
        allowFail: true,
      }).ok;
    },

    freshBaseRef(ctx, ref, opts = {}) {
      return sharedFreshBaseRef(ctx, ref, opts);
    },
  };
}

// ─── Adapter: default ShellPort ─────────────────────────────────────────────

/**
 * Adapter padrão do ShellPort — envolve `node:fs` (promises).
 *
 * `exists` usa `fs.access` (não `fs.existsSync`) para manter consistência
 * assíncrona com os demais métodos. `writeFile` NÃO cria diretórios pais —
 * o consumidor que precisar deve chamar `mkdir` antes (ISP: cada método faz
 * UMA coisa).
 *
 * @returns {ShellPort}
 */
export function createDefaultShellPort() {
  return {
    async exists(filePath) {
      try {
        await fsPromises.access(filePath);
        return true;
      } catch {
        return false;
      }
    },

    async mkdir(dirPath, opts = {}) {
      await fsPromises.mkdir(dirPath, { recursive: !!opts.recursive });
    },

    async copyFile(src, dest) {
      await fsPromises.copyFile(src, dest);
    },

    async readFile(filePath, encoding = 'utf-8') {
      return fsPromises.readFile(filePath, encoding);
    },

    async writeFile(filePath, content, encoding = 'utf-8') {
      await fsPromises.writeFile(filePath, content, encoding);
    },
  };
}
