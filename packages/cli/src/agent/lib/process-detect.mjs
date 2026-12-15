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
 * Sinal ativo complementar (issue #551, Caminho A): entrada FRESCA do
 * `agents-state.json` (`.senescal/agents-state.json` na worktree principal,
 * ver `./state.mjs`) cujo `worktree_path` é EXATAMENTE o path procurado
 * promove o resultado a viva mesmo sem path no argv — nos três SOs. É fonte
 * ADICIONAL, nunca substitutiva: leitura ausente/corrompida é neutra (segue
 * a varredura) e jamais derruba nem inverte o resultado dela.
 * Honestidade do sinal: quem escreve no agents-state é `recordActiveIssue`
 * (`github/lib/issue-switch.mjs`, via `sync start`/`sync state`), não um
 * heartbeat contínuo de hook — o carimbo só nasce na primeira escrita válida
 * e é PRESERVADO nos upserts seguintes (`state.mjs`). "Fresco" aqui =
 * registrado dentro do TTL de 24h (`AGENTS_STATE_SIGNAL_TTL_MS`, espelho do
 * `AGENTS_STATE_TTL_MS` de `./state.mjs` — constante local p/ não criar ciclo
 * state→worktree→process-detect importando o store). Sessão que morreu
 * depois de registrar segue "viva" até o TTL expirar: falso-positivo na
 * direção conservadora de sempre (fail-safe), com o mesmo teto de dano.
 *
 * Teto de dano do falso-negativo residual: warn-only (CLAUDE_SESSION_STALE
 * nunca é auto-removido) + o git recusa remover worktree com árvore suja.
 */

import { execSync } from 'node:child_process';
import { existsSync, readFileSync, readlinkSync, realpathSync } from 'node:fs';
import path from 'node:path';
import { normPath } from './paths.mjs';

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

/** TTL do sinal agents-state (issue #551): espelho local do
 *  `AGENTS_STATE_TTL_MS` de `./state.mjs` (24h) — o mesmo padrão "constante
 *  local, sem importar o outro módulo" que `state.mjs` usa c/ o registry;
 *  importar o store daqui criaria o ciclo state→worktree→process-detect. */
export const AGENTS_STATE_SIGNAL_TTL_MS = 24 * 60 * 60 * 1000;

/**
 * Matching PURO do sinal ativo (issue #551): alguma entrada do agents-state
 * indica sessão VIVA registrada para `wtPath`?
 *
 * Critérios (espelham a sanitize do store, `state.mjs`): objeto simples com
 * `session_id` string não-vazia; `worktree_path` casando EXATAMENTE com
 * `wtPath` (`normPath`: `path.resolve` + lowercase no win32 — mesma chave do
 * resolver, `agent/lib/paths.mjs`); heartbeat legível dentro do TTL
 * (`Date.parse(last_heartbeat ?? started_at ?? '')` finito e `>= now - ttlMs`
 * — heartbeat ilegível NÃO cai no fallback `started_at`, igual ao store).
 * Qualquer shape inválido → entrada ignorada (incl. `worktree_path`
 * não-string — nunca lança nem aborta o `.some()`); lista inválida/vazia ou
 * `wtPath` não-string/vazio → false (neutro: quem chama segue p/ a varredura).
 *
 * @param {unknown} entries — `agents` crus do agents-state.json
 * @param {unknown} wtPath — path absoluto da worktree procurada
 * @param {number|(() => number)} [now] — instante (ms) ou relógio injetado (teste); default Date.now
 * @param {number} [ttlMs] — default AGENTS_STATE_SIGNAL_TTL_MS (24h)
 * @returns {boolean}
 */
export function stateEntriesIndicateAlive(entries, wtPath, now = Date.now, ttlMs = AGENTS_STATE_SIGNAL_TTL_MS) {
  if (!Array.isArray(entries) || typeof wtPath !== 'string' || !wtPath) return false;
  const target = normPath(wtPath);
  if (!target) return false;
  const nowMs = (typeof now === 'function' ? now() : now) ?? Date.now();
  const cutoff = nowMs - ttlMs;
  return entries.some((entry) => {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) return false;
    if (typeof entry.session_id !== 'string' || !entry.session_id) return false;
    if (typeof entry.worktree_path !== 'string' || !entry.worktree_path || normPath(entry.worktree_path) !== target) return false;
    const beat = Date.parse(entry.last_heartbeat ?? entry.started_at ?? '');
    return Number.isFinite(beat) && beat >= cutoff;
  });
}

/**
 * Leitura IMPURA tolerante do sinal ativo: junta os `agents` de todo
 * `.senescal/agents-state.json` encontrado nos ancestrais de `absWtPath`
 * (o arquivo mora na worktree PRINCIPAL — ancestral de `worktrees/<x>` e de
 * `.claude/worktrees/<x>`; sem ctx aqui, a subida de ancestrais é a âncora).
 * Arquivo ausente/corrompido/sem array `agents` contribui ZERO entradas
 * (neutro) e nunca lança — quem decide é o matching puro + a varredura.
 * @param {string} absWtPath — já resolvido (`path.resolve`)
 * @returns {object[]}
 */
function readAgentsStateEntriesFor(absWtPath) {
  const entries = [];
  let dir = absWtPath;
  for (;;) {
    try {
      const parsed = JSON.parse(readFileSync(path.join(dir, '.senescal', 'agents-state.json'), 'utf-8'));
      if (Array.isArray(parsed?.agents)) entries.push(...parsed.agents);
    } catch {
      // ausente ou corrompido neste ancestral → neutro, sobe p/ o próximo
    }
    const parent = path.dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  return entries;
}

/**
 * Detecta se há um processo `claude` (ou `node` rodando claude) vinculado ao
 * path especificado: pelo argv (todos os SOs) e, no Linux, também pelo cwd
 * via `/proc/<pid>/cwd`. O cwd segue invisível no Windows (CIM não expõe) e
 * no macOS (argv-only) — ver header do módulo. Antes da varredura, o sinal
 * ativo do agents-state (ver header) pode promover a viva; falha de leitura
 * dele é neutra e NUNCA derruba nem inverte o resultado da varredura.
 *
 * @param {string} wtPath — path absoluto da worktree a procurar
 * @returns {boolean} true se há processo detectado (ou se a detecção falhou — fail-safe)
 */
export function isSessionAlive(wtPath) {
  if (!wtPath) return true; // path desconhecido → assume viva (fail-safe)
  const normalized = path.resolve(wtPath);
  // Normaliza slashes pra comparação cross-platform (Windows aceita ambos).
  const needle = normalized.replace(/\\/g, '/');

  // Sinal ativo complementar (#551): registro fresco no agents-state p/ este
  // path → viva mesmo sem path no argv. Só PROMOVE (false→true); qualquer
  // falha de leitura é neutra e a varredura abaixo decide como antes.
  try {
    if (stateEntriesIndicateAlive(readAgentsStateEntriesFor(normalized), normalized)) return true;
  } catch {
    // leitura do sinal falhou → neutro, segue p/ a varredura de processos
  }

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
