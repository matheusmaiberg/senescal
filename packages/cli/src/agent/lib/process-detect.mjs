/**
 * agent/lib/process-detect.mjs — Detecção IMPURA de sessão Claude Code viva.
 *
 * Problema: worktrees do Agent SDK ficam em `.claude/worktrees/` sem deixar
 * rastro (lock/pid/socket). A única forma de distinguir sessão viva de lixo
 * pós-merge é procurar um processo `claude` com cwd naquela worktree.
 *
 * Este helper é impuro (execSync) — mora em módulo próprio pra ser mockável
 * nos testes de `worktrees.mjs` (que continua PURO via injeção de
 * `isSessionAliveFn`).
 *
 * Fail-safe: se o `wmic`/`ps` falhar (timeout, permissão, binário ausente),
 * assume sessão VIVA. Motivo: classificar sessão viva como "morta" e o
 * `agent sync prune` avisar "encerre com git worktree remove" seria perda de
 * dados; o contrário (avisar como viva quando está morta) só acumula lixo.
 *
 * Cross-platform:
 *   - Windows: `wmic process where "name='claude.exe' or name='node.exe'"`
 *     retorna CommandLine — busca o path normalizado dentro dele.
 *   - Unix: `ps -eo pid,args` + grep por `claude` E pelo path.
 */

import { execSync } from 'node:child_process';
import path from 'node:path';

const TIMEOUT_MS = 3000;

/**
 * Detecta se há um processo `claude` (ou `node` rodando claude) com o path
 * especificado como cwd / argumento.
 *
 * @param {string} wtPath — path absoluto da worktree a procurar
 * @returns {boolean} true se há processo vivo (ou se a detecção falhou — fail-safe)
 */
export function isSessionAlive(wtPath) {
  if (!wtPath) return true; // path desconhecido → assume viva (fail-safe)
  const normalized = path.resolve(wtPath);
  // Normaliza slashes pra comparação cross-platform (Windows aceita ambos).
  const needle = normalized.replace(/\\/g, '/');

  try {
    if (process.platform === 'win32') {
      // `wmic` sai com exit 0 mesmo sem matches; saída vazia/ruim é ok.
      // `CommandLine` contém o argv completo + cwd muitas vezes.
      const out = execSync(
        'wmic process where "name=\'claude.exe\' or name=\'node.exe\'" get CommandLine,ExecutablePath /format:list 2>nul',
        { encoding: 'utf8', timeout: TIMEOUT_MS, windowsHide: true },
      );
      // Compara normalizado: tanto CommandLine quanto ExecutablePath podem ter o path.
      const normalized_out = out.replace(/\\/g, '/');
      return normalized_out.includes(needle);
    }

    // Unix: ps -eo args (sem truncar) + grep por claude E pelo path.
    // Nota: `ps aux` em alguns ambientes trunca; `ps -eo pid,args` é mais seguro.
    const out = execSync(
      `ps -eo args 2>/dev/null | grep -E '[c]laude' || true`,
      { encoding: 'utf8', timeout: TIMEOUT_MS },
    );
    if (!out.trim()) return false; // nenhum processo claude → morta (com certeza)

    // Entre as linhas que contêm 'claude', procura o path normalizado.
    return out
      .split('\n')
      .some((line) => line.replace(/\\/g, '/').includes(needle));
  } catch {
    // Falha de exec (timeout, wmic ausente, ps quebrado) → assume viva (fail-safe).
    return true;
  }
}
