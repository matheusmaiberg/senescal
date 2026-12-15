/**
 * agent/lib/process-detect.mjs — Detecção IMPURA de sessão Claude Code viva.
 *
 * Problema: worktrees do Agent SDK ficam em `.claude/worktrees/` sem deixar
 * rastro (lock/pid/socket). O único sinal disponível de sessão viva é um
 * processo `claude`/`node` que carregue o path da worktree no ARGV — e, no
 * Linux, também o cwd do processo.
 *
 * Este helper é impuro (execSync) — mora em módulo próprio pra ser mockável
 * nos testes de `worktrees.mjs` (que continua PURO via injeção de
 * `isSessionAliveFn`). O matching normalizado em si é PURO e exportado
 * (`processListContainsNeedle`), testável sem processo real.
 *
 * Fail-safe: se CIM/wmic/`ps` falhar (timeout, permissão, binário ausente),
 * assume sessão VIVA. Motivo: classificar sessão viva como "morta" e o
 * `agent sync prune` avisar "encerre com git worktree remove" seria perda de
 * dados; o contrário (avisar como viva quando está morta) só acumula lixo.
 *
 * Cobertura por SO (honestidade epistêmica):
 *   - Windows: PowerShell CIM (`Get-CimInstance Win32_Process`) é o caminho
 *     primário — o `wmic` foi removido do Windows moderno e resta só como
 *     fallback legado. O CIM NÃO expõe o cwd do processo (limitação residual
 *     do Windows): a detecção casa o path contra CommandLine +
 *     ExecutablePath, case-insensitive (paths Windows casam
 *     independentemente de caso; mesma convenção de `caseInsensitivePaths`
 *     em worktrees.mjs). Sessão viva cujo path não esteja no argv segue
 *     invisível no Windows — "nenhum processo detectado" ≠ "nenhum processo
 *     existe".
 *   - Linux: `ps -eo pid=,args=`; casa pelo argv (case-sensitive, como o
 *     Unix sempre foi) OU pelo cwd via `readlink /proc/<pid>/cwd` == path
 *     procurado — na forma lexical ou na física (`realpath`: /proc/<pid>/cwd
 *     é symlink-resolvido, então um needle sob symlink só casa na forma
 *     real). Fecha o falso-negativo
 *     de sessão viva cujo path não está no argv. Processo morto entre o
 *     `ps` e o `readlink` não derruba a detecção (try/catch por pid).
 *   - macOS (e demais Unix sem /proc): argv-only — `ps args` não expõe cwd
 *     e não há /proc para consultar; mesma limitação do Windows.
 *
 * Teto de dano do falso-negativo residual: warn-only (CLAUDE_SESSION_STALE
 * nunca é auto-removido) + o git recusa remover worktree com árvore suja.
 */

import { execSync } from 'node:child_process';
import { existsSync, readlinkSync, realpathSync } from 'node:fs';
import path from 'node:path';

const TIMEOUT_MS = 3000;
// Timeout dedicado do CIM: subir o PowerShell + consultar o Win32_Process já
// leva ~2,3–2,7s numa máquina típica — com os 3000ms gerais, qualquer carga
// extra estouraria o timeout, cairia no wmic (ausente no Windows moderno) e
// voltaria ao fail-safe cego (true pra tudo). wmic (binário local rápido) e
// o ramo Unix (`ps`) mantêm TIMEOUT_MS.
const WIN32_CIM_TIMEOUT_MS = 10000;

// Windows primário: CIM via PowerShell. CommandLine + ExecutablePath um por
// linha por processo — o matching é `contains` no output normalizado, então
// linhas separadas preservam a semântica do antigo `/format:list` do wmic.
// Escapes: `\"` pro cmd.exe não fechar as aspas do -Command; \' idem dentro.
const WIN32_CIM_CMD =
  'powershell -NoProfile -NonInteractive -Command "Get-CimInstance Win32_Process -Filter \\"Name=\'claude.exe\' OR Name=\'node.exe\'\\" | ForEach-Object { $_.CommandLine; $_.ExecutablePath }"';
// Fallback legado (Windows antigo sem PowerShell CIM disponível): wmic.
// Sai com exit 0 mesmo sem matches; saída vazia/ruim é ok.
const WIN32_WMIC_CMD =
  'wmic process where "name=\'claude.exe\' or name=\'node.exe\'" get CommandLine,ExecutablePath /format:list 2>nul';

/**
 * Matching PURO: o output de uma listagem de processos contém o needle?
 *
 * Normalização: barras invertidas sempre viram `/`. O caso é parametrizado:
 *   - Default (`caseInsensitive: false`): caso preservado — semântica Unix
 *     histórica (`/tmp/Foo` ≠ `/tmp/foo`), usada pelo ramo Unix.
 *   - `caseInsensitive: true` (só o ramo Windows passa): lowercase nos dois
 *     lados — paths Windows casam independentemente de caso, cobrindo o
 *     casing divergente entre argv e `git worktree list` (#398, review c1 F3).
 *
 * Aceita os dois formatos de saída:
 *   - CIM: linhas soltas de CommandLine (e ExecutablePath) por processo
 *   - wmic `/format:list` (legado): blocos `CommandLine=...` /
 *     `ExecutablePath=...` separados por linha em branco
 *
 * @param {unknown} output — stdout da listagem (`ps`/CIM/wmic); null/vazio → false
 * @param {unknown} needle — path procurado (qualquer convenção de barras); vazio → false
 * @param {{ caseInsensitive?: boolean }} [options] — default false (case-sensitive, Unix);
 *        true só no Windows
 * @returns {boolean}
 */
export function processListContainsNeedle(output, needle, { caseInsensitive = false } = {}) {
  if (!output || !needle) return false;
  let normalizedOut = String(output).replace(/\\/g, '/');
  let normalizedNeedle = String(needle).replace(/\\/g, '/');
  if (caseInsensitive) {
    normalizedOut = normalizedOut.toLowerCase();
    normalizedNeedle = normalizedNeedle.toLowerCase();
  }
  return normalizedOut.includes(normalizedNeedle);
}

/**
 * Detecta se há um processo `claude` (ou `node` rodando claude) vinculado ao
 * path especificado: pelo argv (todos os SOs) e, no Linux, também pelo cwd
 * via `/proc/<pid>/cwd`. O cwd segue invisível no Windows (CIM não expõe) e
 * no macOS (argv-only) — ver header do módulo.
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
      // CIM primeiro; wmic só se o PowerShell CIM falhar (binário ausente,
      // timeout, exit != 0). Se ambos falharem, o throw cai no catch externo
      // → true (fail-safe). CIM com sucesso e saída vazia = nenhum processo
      // claude/node → false, sem fallback.
      let out;
      try {
        out = execSync(WIN32_CIM_CMD, {
          encoding: 'utf8',
          timeout: WIN32_CIM_TIMEOUT_MS,
          windowsHide: true,
        });
      } catch {
        out = execSync(WIN32_WMIC_CMD, {
          encoding: 'utf8',
          timeout: TIMEOUT_MS,
          windowsHide: true,
        });
      }
      // Windows: paths casam independente de caso → caseInsensitive explícito.
      return processListContainsNeedle(out, needle, { caseInsensitive: true });
    }

    // Unix: ps -eo pid=,args= (sem truncar) + grep por claude. O pid prefixa
    // a linha pra permitir a checagem de /proc/<pid>/cwd no Linux abaixo.
    const out = execSync(
      `ps -eo pid=,args= 2>/dev/null | grep -E '[c]laude' || true`,
      { encoding: 'utf8', timeout: TIMEOUT_MS },
    );
    if (!out.trim()) return false; // nenhum processo claude visível → nada pode casar

    // F3: /proc/<pid>/cwd é o path FÍSICO (symlink-resolvido pelo kernel) —
    // um needle lexical sob symlink (ex.: /tmp → /private/tmp, home via
    // symlink) nunca bateria por igualdade. Calcula o needle real UMA vez
    // pro loop; se o wtPath não existir mais (worktree já removida), o
    // realpath lança e cai pro lexical. O argv continua contra o lexical.
    let realNeedle = needle;
    try {
      realNeedle = realpathSync(normalized).replace(/\\/g, '/');
    } catch {
      // path não resolvível → mantém o needle lexical
    }

    for (const line of out.split('\n')) {
      const match = line.match(/^\s*(\d+)\s+(.*)$/);
      const pid = match ? match[1] : null;
      const args = match ? match[2] : line;

      // 1) argv contém o path (todos os Unix; único sinal no macOS).
      //    Sem opção → case-sensitive (preserva a semântica Unix histórica).
      if (processListContainsNeedle(args, needle)) return true;

      // 2) Linux: cwd do processo == path procurado, via /proc/<pid>/cwd.
      //    Só quando /proc existir pro pid; processo morto entre o ps e o
      //    readlink (ou permissão negada) é ignorado, nunca derruba o loop.
      //    Igualdade (não contains): cwd é um path exato, comparável
      //    diretamente após normalizar as barras — case-sensitive no Linux.
      //    Compara contra needle lexical E real (ver realNeedle acima).
      if (pid && existsSync(`/proc/${pid}/cwd`)) {
        try {
          const cwd = readlinkSync(`/proc/${pid}/cwd`).replace(/\\/g, '/');
          if (cwd === needle || cwd === realNeedle) return true;
        } catch {
          // processo morreu ou sumiu entre ps e readlink → ignora este pid
        }
      }
    }
    return false;
  } catch {
    // Falha de exec (timeout, CIM+wmic ausentes, ps quebrado) → assume viva (fail-safe).
    return true;
  }
}
