/**
 * agent/lib/state.mjs — AgentStateStore (TG-03, issue #173).
 *
 * Adapter de I/O puro para `.senescal/agents-state.json`: estado EFÊMERO
 * (GITIGNORADO) de metadados de sessão que o git sozinho não sabe responder —
 * `persona` (papel assumido), `active_issue`, `last_heartbeat`. Cada entrada é
 * identificada por `session_id`.
 *
 * ISP (AC das duas frentes de TG-03): este módulo SÓ lê/escreve o arquivo —
 * nenhuma lógica de "quais sessões existem" ou "qual worktree pertence a qual
 * persona" mora aqui (isso é responsabilidade de ./resolver.mjs, que CONSOME
 * este store como uma das fontes, nunca o contrário). Um consumidor que só
 * precisa persistir heartbeat não precisa depender de git/worktree — só deste
 * módulo.
 *
 * Âncora de path: worktree PRINCIPAL (mainWorktreePath) — mesmo raciocínio de
 * ./mailbox.mjs: o estado é uma "mesa comum" entre hub e spokes, cada um numa
 * worktree física diferente.
 *
 * First run (AC-013): leitura é PURA — `readState` devolve `{ agents: [] }`
 * sem persistir quando o arquivo ainda não existe (uma query que escreve seria
 * efeito colateral em comandos read-only como `agent check list`, sujando o
 * worktree principal — finding do review c1). O arquivo nasce no primeiro
 * WRITE real (`upsertAgentState`/`writeState`), sem passo de setup manual.
 */

import fs from 'node:fs';
import path from 'node:path';
import { withFileLock } from '#lib/file-lock';
import { mainWorktreePath } from './worktree.mjs';

const STATE_FILENAME = 'agents-state.json';

/** TTL de expiração (issue #509): mesmo valor do session-registry (24h sobre
 *  `last_heartbeat`) — constante local, sem importar o registry (sem acoplamento
 *  state→registry por um número só). */
export const AGENTS_STATE_TTL_MS = 24 * 60 * 60 * 1000;

/**
 * Estado vazio SEMPRE fresco (nova instância a cada chamada) — um singleton
 * `{ agents: [] }` compartilhado seria mutado pelo `push` de upsertAgentState
 * (spread raso não clona o array interno) e vazaria estado entre chamadas.
 */
function emptyState() {
  return { agents: [] };
}

/** Caminho absoluto de `.senescal/agents-state.json`, ancorado na worktree principal. */
export function stateFilePath(ctx) {
  return path.join(mainWorktreePath(ctx), '.senescal', STATE_FILENAME);
}

/**
 * Sanitiza `agents` cru: só objetos simples com `session_id` string não-vazia
 * sobrevivem, deduplicados por `session_id` (última ocorrência vence). Sem
 * isto, uma entrada `null`/sem-id fazia get/upsert/remove lançarem TypeError
 * para sempre (o fail-soft do parse não bastava — o shape era o problema).
 *
 * Expiração por TTL (issue #509): entrada cujo heartbeat está além do TTL sai
 * da view — como todo write passa por aqui (readStateFile podado alimenta
 * upsert/remove; writeState sanitiza antes de gravar), a poda em memória vira
 * purga física no próximo write real, sem a LEITURA escrever nada (readState
 * continua puro). Ordem: dedup PRIMEIRO, poda depois — a última ocorrência é a
 * versão autoritativa da sessão, então é o heartbeat DELA que decide ficar/sair
 * (podar durante a varredura manteria uma ocorrência antiga "fresca" que a
 * última, stale, deveria ter aposentado).
 *
 * Predicado espelha `_pruneStale` do session-registry.mjs:
 * `Date.parse(last_heartbeat ?? started_at ?? '')` finito e `>= cutoff` fica.
 * Sem timestamp legível (ausente ou string inválida) ⇒ `NaN` ⇒ FORA — mesma
 * decisão do registry; note que `??` só cai p/ `started_at` quando
 * `last_heartbeat` é null/undefined (heartbeat ilegível NÃO é salvo pelo
 * fallback). Nenhum escritor atual grava `started_at` em agents-state (shape:
 * session_id/persona/worktree_path/active_issue/last_heartbeat) — o fallback
 * é defensivo p/ arquivos legados, igual ao registry.
 *
 * @param {unknown} raw
 * @param {{ now?: number|(() => number), ttlMs?: number }} [opts] `now` aceita
 *   instante fixo (teste) ou relógio injetado (padrão do registry); produção
 *   usa os defaults (Date.now, AGENTS_STATE_TTL_MS).
 * @returns {object[]}
 */
export function sanitizeAgents(raw, { now = Date.now, ttlMs = AGENTS_STATE_TTL_MS } = {}) {
  if (!Array.isArray(raw)) return [];
  const byId = new Map();
  for (const a of raw) {
    if (!a || typeof a !== 'object' || Array.isArray(a)) continue;
    if (typeof a.session_id !== 'string' || !a.session_id) continue;
    byId.set(a.session_id, a);
  }
  const cutoff = resolveNowMs(now) - ttlMs;
  return [...byId.values()].filter((a) => {
    const beat = Date.parse(a?.last_heartbeat ?? a?.started_at ?? '');
    return Number.isFinite(beat) && beat >= cutoff;
  });
}

/** Resolve o relógio injetável (`opts.now`: função, instante fixo ou ausente ⇒ Date.now). */
function resolveNowMs(now) {
  const v = typeof now === 'function' ? now() : now;
  return v ?? Date.now();
}

function readStateFile(file, opts) {
  try {
    const parsed = JSON.parse(fs.readFileSync(file, 'utf-8'));
    return { agents: sanitizeAgents(parsed?.agents, opts) };
  } catch {
    return emptyState();
  }
}

function writeRaw(file, state) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  // Tmp POR PROCESSO (padrão de session-registry.mjs): tmp fixo compartilhado
  // fazia dois escritores concorrentes um apagar/renomear o tmp do outro.
  const tmp = `${file}.${process.pid}.tmp`;
  const payload = JSON.stringify(state, null, 2) + '\n';
  try {
    fs.writeFileSync(tmp, payload, 'utf-8');
    fs.renameSync(tmp, file);
  } catch {
    try { fs.rmSync(tmp, { force: true }); } catch { /* best-effort */ }
    fs.writeFileSync(file, payload, 'utf-8');
  }
}

/**
 * Read-modify-write sob `withFileLock` (mesmo lock de sessions.json). Antes
 * era SEM lock: dois processos lendo o mesmo snapshot e escrevendo por cima
 * um do outro perdiam updates em silêncio (reproduzido: 3 processos × 15
 * upserts = 15/45 entradas sobreviventes).
 *
 * Degradação: se o LOCK não pode ser adquirido (timeout/stale — nunca quando
 * `fn` já rodou e lançou), executa `fn` sem lock em vez de lançar: o estado
 * é efêmero/self-healing e travar quem chama (issue-switch/checkpoint) por
 * causa dele é pior que o lost-update raro desse caminho degradado.
 * @param {string} file
 * @param {() => any} fn
 * @param {{ timeoutMs?: number, staleMs?: number, retryDelayMs?: number }} [lockOpts]
 */
function withStateLock(file, fn, lockOpts = {}) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  let acquired = false;
  try {
    return withFileLock(file, () => { acquired = true; return fn(); }, lockOpts);
  } catch (err) {
    if (acquired) throw err;
    return fn();
  }
}

/**
 * Lê `.senescal/agents-state.json`. Leitura PURA (sem efeito colateral):
 * first run (AC-013) — arquivo ainda não existe → devolve `{ agents: [] }`
 * SEM persistir nada; a criação do arquivo acontece no primeiro write real
 * (`upsertAgentState`/`writeState`). Fail-soft: JSON corrompido também degrada
 * para `{ agents: [] }` (nunca lança) — este store é estado descartável de
 * coordenação, não fonte de verdade de nada crítico; preferimos "esquecer" a
 * travar o CLI. Entradas malformadas/duplicadas/expiradas (TTL, issue #509)
 * dentro de `agents` são filtradas/dedupadas/podadas na leitura
 * (sanitizeAgents) — shape podre não pode derrubar consumidores
 * (`getAgentState`/resolver) com TypeError, e a view podada não é persistida
 * aqui: só o próximo write real purga o disco.
 *
 * @param {object} ctx
 * @param {{ now?: number|(() => number), ttlMs?: number }} [opts] relógio/TTL
 *   de expiração — só teste; produção omite. Assinatura externa estável
 *   (parâmetro opcional aditivo) e leitura continua PURA (nada é escrito).
 * @returns {{ agents: Array<{ session_id: string, persona?: string|null,
 *             worktree_path?: string|null, active_issue?: string|null,
 *             last_heartbeat?: string|null }> }}
 */
export function readState(ctx, opts) {
  return readStateFile(stateFilePath(ctx), opts);
}

/**
 * Grava o estado completo (substitui o arquivo inteiro). Uso direto raro —
 * prefira `upsertAgentState`/`removeAgentState` para edições incrementais.
 * @param {object} ctx
 * @param {{ agents: object[] }} state
 */
export function writeState(ctx, state, lockOpts = {}, opts) {
  const file = stateFilePath(ctx);
  const clean = { agents: sanitizeAgents(state?.agents, opts) };
  withStateLock(file, () => writeRaw(file, clean), lockOpts);
}

/**
 * Insere ou atualiza (merge raso) a entrada de uma sessão, casada por
 * `session_id`. Read-modify-write sob lock (ver withStateLock) e tmp
 * por-processo: concorrência entre processos não perde mais updates nem
 * colide no rename. O path é resolvido FORA do lock (mainWorktreePath spawna
 * git — segurá-lo na seção crítica serializaria todos os writers atrás de um
 * spawn); dentro do lock relê-se o arquivo direto.
 *
 * Carimbo de heartbeat (#509, ciclo 2): upsert é atividade da sessão, então se
 * a entrada resultante não tiver `last_heartbeat` legível (ausente ou
 * `Date.parse` não-finito — ex.: `recordActiveIssue` em
 * github/lib/issue-switch.mjs, que grava só session_id/worktree_path/
 * active_issue), estampa `last_heartbeat = agora` (relógio de `opts.now`).
 * Sem isto a entrada nasceria já podável pelo TTL e sumiria de
 * resolver/`agent check list` na leitura seguinte. Heartbeat válido dado pelo
 * chamador (ou herdado do merge) é PRESERVADO — nunca sobrescrito.
 *
 * @param {object} ctx
 * @param {{ session_id: string, persona?: string, worktree_path?: string,
 *           active_issue?: string, last_heartbeat?: string }} entry
 * @param {{ timeoutMs?: number, staleMs?: number, retryDelayMs?: number }} [lockOpts]
 * @param {{ now?: number|(() => number), ttlMs?: number }} [opts]
 * @returns {object} a entrada resultante (já mesclada, com carimbo se aplicado)
 */
export function upsertAgentState(ctx, entry, lockOpts = {}, opts) {
  if (!entry?.session_id) {
    throw new Error('upsertAgentState: campo "session_id" é obrigatório');
  }
  const file = stateFilePath(ctx);
  return withStateLock(file, () => {
    const state = readStateFile(file, opts);
    const idx = state.agents.findIndex((a) => a.session_id === entry.session_id);
    const merged = { ...(idx >= 0 ? state.agents[idx] : {}), ...entry };
    if (!Number.isFinite(Date.parse(merged.last_heartbeat ?? ''))) {
      merged.last_heartbeat = new Date(resolveNowMs(opts?.now)).toISOString();
    }
    if (idx >= 0) state.agents[idx] = merged;
    else state.agents.push(merged);
    writeRaw(file, state);
    return merged;
  }, lockOpts);
}

/**
 * Remove a entrada de uma sessão pelo `session_id`. No-op silencioso se não existir.
 * @param {object} ctx
 * @param {string} sessionId
 * @returns {boolean} true se algo foi removido
 */
export function removeAgentState(ctx, sessionId, lockOpts = {}, opts) {
  const file = stateFilePath(ctx);
  return withStateLock(file, () => {
    const state = readStateFile(file, opts);
    const before = state.agents.length;
    state.agents = state.agents.filter((a) => a.session_id !== sessionId);
    if (state.agents.length !== before) writeRaw(file, state);
    return state.agents.length !== before;
  }, lockOpts);
}

/**
 * Lookup direto por `session_id`. `null` se não houver entrada.
 * @param {object} ctx
 * @param {string} sessionId
 * @returns {object|null}
 */
export function getAgentState(ctx, sessionId, opts) {
  return readState(ctx, opts).agents.find((a) => a.session_id === sessionId) ?? null;
}
