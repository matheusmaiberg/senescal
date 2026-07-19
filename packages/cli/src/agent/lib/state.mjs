/**
 * agent/lib/state.mjs — AgentStateStore (TG-03, issue #173).
 *
 * Adapter de I/O puro para `.prismanage/agents-state.json`: estado EFÊMERO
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
import { mainWorktreePath } from './worktree.mjs';

const STATE_FILENAME = 'agents-state.json';

/**
 * Estado vazio SEMPRE fresco (nova instância a cada chamada) — um singleton
 * `{ agents: [] }` compartilhado seria mutado pelo `push` de upsertAgentState
 * (spread raso não clona o array interno) e vazaria estado entre chamadas.
 */
function emptyState() {
  return { agents: [] };
}

/** Caminho absoluto de `.prismanage/agents-state.json`, ancorado na worktree principal. */
export function stateFilePath(ctx) {
  return path.join(mainWorktreePath(ctx), '.prismanage', STATE_FILENAME);
}

function writeRaw(file, state) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(state, null, 2) + '\n', 'utf-8');
  fs.renameSync(tmp, file);
}

/**
 * Lê `.prismanage/agents-state.json`. Leitura PURA (sem efeito colateral):
 * first run (AC-013) — arquivo ainda não existe → devolve `{ agents: [] }`
 * SEM persistir nada; a criação do arquivo acontece no primeiro write real
 * (`upsertAgentState`/`writeState`). Fail-soft: JSON corrompido também degrada
 * para `{ agents: [] }` (nunca lança) — este store é estado descartável de
 * coordenação, não fonte de verdade de nada crítico; preferimos "esquecer" a
 * travar o CLI.
 *
 * @param {object} ctx
 * @returns {{ agents: Array<{ session_id: string, persona?: string|null,
 *             worktree_path?: string|null, active_issue?: string|null,
 *             last_heartbeat?: string|null }> }}
 */
export function readState(ctx) {
  const file = stateFilePath(ctx);
  if (!fs.existsSync(file)) {
    return emptyState();
  }
  try {
    const parsed = JSON.parse(fs.readFileSync(file, 'utf-8'));
    return parsed && Array.isArray(parsed.agents) ? parsed : emptyState();
  } catch {
    return emptyState();
  }
}

/**
 * Grava o estado completo (substitui o arquivo inteiro). Uso direto raro —
 * prefira `upsertAgentState`/`removeAgentState` para edições incrementais.
 * @param {object} ctx
 * @param {{ agents: object[] }} state
 */
export function writeState(ctx, state) {
  writeRaw(stateFilePath(ctx), state && Array.isArray(state.agents) ? state : { agents: [] });
}

/**
 * Insere ou atualiza (merge raso) a entrada de uma sessão, casada por
 * `session_id`. Sem lock — premissa DIFERENTE da de mailbox.mjs (lá é append
 * atômico por linha): aqui o arquivo é ÚNICO e COMPARTILHADO com
 * read-modify-write completo, então dois upserts concorrentes podem PERDER um
 * update (o último write vence a janela inteira) — nunca CORROMPER o arquivo,
 * porque writeRaw grava via tmp+rename atômico. Aceitável para o caso de uso:
 * o estado é efêmero e self-healing (a entrada perdida é re-escrita no próximo
 * heartbeat/upsert da sessão dona).
 *
 * @param {object} ctx
 * @param {{ session_id: string, persona?: string, worktree_path?: string,
 *           active_issue?: string, last_heartbeat?: string }} entry
 * @returns {object} a entrada resultante (já mesclada)
 */
export function upsertAgentState(ctx, entry) {
  if (!entry?.session_id) {
    throw new Error('upsertAgentState: campo "session_id" é obrigatório');
  }
  const state = readState(ctx);
  const idx = state.agents.findIndex((a) => a.session_id === entry.session_id);
  const merged = { ...(idx >= 0 ? state.agents[idx] : {}), ...entry };
  if (idx >= 0) state.agents[idx] = merged;
  else state.agents.push(merged);
  writeState(ctx, state);
  return merged;
}

/**
 * Remove a entrada de uma sessão pelo `session_id`. No-op silencioso se não existir.
 * @param {object} ctx
 * @param {string} sessionId
 * @returns {boolean} true se algo foi removido
 */
export function removeAgentState(ctx, sessionId) {
  const state = readState(ctx);
  const before = state.agents.length;
  state.agents = state.agents.filter((a) => a.session_id !== sessionId);
  if (state.agents.length !== before) writeState(ctx, state);
  return state.agents.length !== before;
}

/**
 * Lookup direto por `session_id`. `null` se não houver entrada.
 * @param {object} ctx
 * @param {string} sessionId
 * @returns {object|null}
 */
export function getAgentState(ctx, sessionId) {
  return readState(ctx).agents.find((a) => a.session_id === sessionId) ?? null;
}
