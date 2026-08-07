/**
 * agent/lib/process-detect.mjs — Detecção IMPURA de sessão Claude Code viva.
 *
 * Problema: worktrees do Agent SDK ficam em `.claude/worktrees/` sem deixar
 * rastro (lock/pid/socket). O único sinal disponível de sessão viva é um
 * processo `claude`/`node` que carregue o path da worktree no ARGV.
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
 * LIMITAÇÃO CONHECIDA (honestidade epistêmica): nem `wmic CommandLine` nem
 * `ps args` expõem o CWD do processo — o cwd é INVISÍVEL para este detector.
 * A detecção casa o path contra o argv: cobre CONFIABILMENTE a direção
 * falso-positivo (qualquer processo com o path no argv marca viva), mas pode
 * dar falso-negativo quando a sessão viva não carrega o path no argv
 * (demonstrado empiricamente no Windows — ver flaw
 * `win32-detector-cwd-invisivel` em `.prismanage/falhas.md`). "Nenhum
 * processo detectado" ≠ "nenhum processo existe". Teto de dano do
 * falso-negativo: warn-only (CLAUDE_SESSION_STALE nunca é auto-removido) +
 * o git recusa remover worktree com árvore suja.
 *
 * Cross-platform:
 *   - Windows: `wmic process where "name='claude.exe' or name='node.exe'"`
 *     retorna CommandLine + ExecutablePath — busca o path normalizado dentro
 *     deles, case-insensitive (paths Windows casam independentemente de
 *     caso; mesma convenção de `caseInsensitivePaths` em worktrees.mjs).
 *     Nota: o wmic NÃO expõe o cwd — a parte do argv é o único sinal.
 *   - Unix: `ps -eo args` + grep por `claude` E pelo path. Mesma limitação
 *     (`ps args` também não expõe cwd; direções futuras: Linux
 *     `readlink /proc/<pid>/cwd`, macOS `lsof`).
 */

import { execSync } from 'node:child_process';
import path from 'node:path';

const TIMEOUT_MS = 3000;

/**
 * Detecta se há um processo `claude` (ou `node` rodando claude) cujo argv
 * contenha o path especificado. NÃO vê o cwd do processo (wmic/ps não o
 * expõem — ver limitação no header do módulo).
 *
 * @param {string} wtPath — path absoluto da worktree a procurar
 * @returns {boolean} true se há processo detectado (ou se a detecção falhou — fail-safe)
 */
export function isSessionAlive(wtPath) {
  if (!wtPath) return true; // path desconhecido → assume viva (fail-safe)
  const normalized = path.resolve(wtPath);
  // Normaliza slashes pra comparação cross-platform (Windows aceita ambos).
  const needle = normalized.replace(/\\/g, '/');

  try {
    if (process.platform === 'win32') {
      // `wmic` sai com exit 0 mesmo sem matches; saída vazia/ruim é ok.
      // `CommandLine` contém o argv completo; o wmic NÃO expõe o cwd do
      // processo (a detecção casa só contra argv/ExecutablePath — ver
      // limitação no header do módulo).
      const out = execSync(
        'wmic process where "name=\'claude.exe\' or name=\'node.exe\'" get CommandLine,ExecutablePath /format:list 2>nul',
        { encoding: 'utf8', timeout: TIMEOUT_MS, windowsHide: true },
      );
      // Compara normalizado: tanto CommandLine quanto ExecutablePath podem ter
      // o path. Case-insensitive nos dois lados (#398, review c1 F3): paths
      // Windows casam independentemente de caso (convenção
      // `caseInsensitivePaths` de worktrees.mjs); divergência de casing entre
      // argv e `git worktree list` viraria falso-stale.
      const normalized_out = out.replace(/\\/g, '/').toLowerCase();
      return normalized_out.includes(needle.toLowerCase());
    }

    // Unix: ps -eo args (sem truncar) + grep por claude E pelo path.
    // Nota: `ps aux` em alguns ambientes trunca; `ps -eo pid,args` é mais seguro.
    const out = execSync(
      `ps -eo args 2>/dev/null | grep -E '[c]laude' || true`,
      { encoding: 'utf8', timeout: TIMEOUT_MS },
    );
    if (!out.trim()) return false; // nenhum processo claude visível → nada pode casar

    // Entre as linhas que contêm 'claude', procura o path normalizado.
    return out
      .split('\n')
      .some((line) => line.replace(/\\/g, '/').includes(needle));
  } catch {
    // Falha de exec (timeout, wmic ausente, ps quebrado) → assume viva (fail-safe).
    return true;
  }
}
