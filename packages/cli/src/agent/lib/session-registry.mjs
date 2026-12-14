/**
 * agent/lib/session-registry.mjs — Registry de sessões ativas + round-robin de personas.
 *
 * TG-16 (spec agent-comms, decisão D-06): cada janela/sessão do Claude assume
 * automaticamente uma persona via round-robin, registrada num arquivo local
 * (`.senescal/sessions.json`, gitignored) compartilhado por todas as
 * worktrees do repositório.
 *
 * Arquitetura — ports & adapters (ISP):
 *   - Port `PersonaSource` (capacidade segregada): só sabe LISTAR personas.
 *     Implementação padrão: `ConfigPersonaSource` (lê `agents.personas` do
 *     config do projeto — multi-projeto, nada hardcoded).
 *   - Port `SessionRegistry` (contrato em JSDoc): register / list / isActive /
 *     remove / assignRoundRobin.
 *   - Adapter `JsonFileSessionRegistry`: persiste em JSON local. Trocável por
 *     outro backend (sqlite, serviço) sem tocar nos consumidores.
 *
 * Round-robin: primeira persona (na ordem do config) NÃO ativa no registry.
 * Provider hint best-effort: persona livre com `preferred_provider` igual ao
 * provider detectado tem prioridade sobre a ordem.
 *
 * First-run: arquivo ausente ⇒ tratado como vazio (nunca lança); o primeiro
 * register cria o arquivo.
 */

import fs from 'node:fs';
import path from 'node:path';
import { withFileLock } from '#lib/file-lock';

// ─── Detecção de provider (best-effort, via env) ─────────────────────────────

/**
 * Detecta o provider da sessão atual pelo ambiente. Best-effort e determinístico:
 *   1. `ANTHROPIC_BASE_URL` contém `3456` ou `ccr` → 'ccr' (Claude Code Router);
 *   2. `ANTHROPIC_BASE_URL` presente (outro host) → 'custom';
 *   3. qualquer outra env `ANTHROPIC_*` presente → 'anthropic';
 *   4. senão → 'unknown'.
 *
 * @param {NodeJS.ProcessEnv} [env]
 * @returns {string}
 */
export function detectProvider(env = process.env) {
  const baseUrl = env?.ANTHROPIC_BASE_URL;
  if (baseUrl) {
    if (/3456|ccr/i.test(baseUrl)) return 'ccr';
    return 'custom';
  }
  if (env && Object.keys(env).some((k) => k.startsWith('ANTHROPIC_') && env[k])) return 'anthropic';
  return 'unknown';
}

/**
 * Sanitiza o array cru do arquivo: só objetos simples com `id`/`persona`
 * strings não-vazias sobrevivem, deduplicados por `id` (fica o heartbeat mais
 * recente). Sem isto, UMA entrada podre (`null`, sem id) lançava em
 * `_pruneStale`/`_assignFrom` para sempre — register capturava e devolvia
 * fail-open, bricando o registry inteiro até alguém apagar o arquivo na mão.
 * @param {unknown} raw
 * @returns {SessionRecord[]}
 */
function sanitizeSessions(raw) {
  if (!Array.isArray(raw)) return [];
  const byId = new Map();
  for (const s of raw) {
    if (!s || typeof s !== 'object' || Array.isArray(s)) continue;
    if (typeof s.id !== 'string' || !s.id || typeof s.persona !== 'string' || !s.persona) continue;
    const prev = byId.get(s.id);
    if (!prev) { byId.set(s.id, s); continue; }
    const beat = (x) => { const t = Date.parse(x?.last_heartbeat ?? x?.started_at ?? ''); return Number.isFinite(t) ? t : -Infinity; };
    if (beat(s) > beat(prev)) byId.set(s.id, s);
  }
  return [...byId.values()];
}

// ─── Schema ──────────────────────────────────────────────────────────────────

/**
 * @typedef {object} Persona
 * @property {string} role    — chave em `agents.personas` (ex.: 'orquestrador')
 * @property {string} name    — nome exibível (ex.: 'Otto Rios')
 * @property {string|null} title
 * @property {string|null} voice
 * @property {string|null} preferred_provider — provider preferido (best-effort)
 */

/**
 * @typedef {object} SessionRecord
 * @property {string} id             — session_id (UUID do transcript)
 * @property {string} persona        — role da persona atribuída
 * @property {string} persona_name   — nome exibível da persona
 * @property {string} provider       — 'anthropic' | 'zai' | 'kimi-code' | 'unknown' | ...
 * @property {string|null} worktree_path
 * @property {string} started_at     — ISO 8601
 * @property {string} last_heartbeat — ISO 8601
 */

/**
 * Port SessionRegistry — contrato que qualquer adapter deve honrar.
 * @typedef {object} SessionRegistry
 * @property {(sessionId: string, opts?: { provider?: string, worktreePath?: string|null }) =>
 *   { session: SessionRecord|null, persona: Persona|null, reused: boolean }} register
 * @property {() => SessionRecord[]} list
 * @property {(sessionId: string) => boolean} isActive
 * @property {(sessionId: string) => boolean} remove
 * @property {(providerHint?: string|null) => Persona|null} assignRoundRobin
 */

// ─── Port: PersonaSource (ISP — capacidade segregada do registry) ────────────

/**
 * Fonte de personas a partir do config do projeto (`agents.personas`).
 * Multi-projeto por construção: recebe o objeto config, não lê arquivo fixo.
 */
export class ConfigPersonaSource {
  /** @param {object} config — ctx.config (ou objeto equivalente em teste) */
  constructor(config) {
    this._personas = config?.agents?.personas ?? {};
  }

  /**
   * Personas na ordem declarada no config (ordem = prioridade do round-robin).
   * @returns {Persona[]}
   */
  list() {
    return Object.entries(this._personas).map(([role, p]) => ({
      role,
      name: p?.name ?? role,
      title: p?.title ?? null,
      voice: p?.voice ?? null,
      preferred_provider: p?.preferred_provider ?? p?.preferredProvider ?? null,
    }));
  }
}

// ─── Adapter: JsonFileSessionRegistry ────────────────────────────────────────

const DEFAULT_TTL_MS = 24 * 60 * 60 * 1000; // 24h — sessão sem heartbeat some

/**
 * Adapter JSON-file do port SessionRegistry.
 * Schema do arquivo: `{ "sessions": SessionRecord[] }`.
 *
 * @implements {SessionRegistry}
 */
export class JsonFileSessionRegistry {
  /**
   * @param {{ filePath: string,
   *           personaSource: { list(): Persona[] },
   *           ttlMs?: number,
   *           now?: () => number,
   *           lockOpts?: { timeoutMs?: number, staleMs?: number, retryDelayMs?: number } }} opts
   *   `lockOpts` repassado a `withFileLock` em `register`/`remove` — só existe
   *   pra permitir teste determinístico do caminho de degradação (lock preso);
   *   produção usa os defaults do próprio `#lib/file-lock`.
   */
  constructor({ filePath, personaSource, ttlMs = DEFAULT_TTL_MS, now = Date.now, lockOpts = {} }) {
    this.filePath = filePath;
    this.personaSource = personaSource;
    this.ttlMs = ttlMs;
    this.now = now;
    this.lockOpts = lockOpts;
  }

  /**
   * @returns {SessionRecord[]} — arquivo ausente/corrompido/shape errado ⇒ []
   * (first-run); entradas malformadas/duplicadas são filtradas/dedupadas
   * (ver sanitizeSessions). NÃO aplica TTL — quem decide a view é o chamador
   * (list/isActive podam; register poda antes de atribuir).
   */
  _read() {
    try {
      const parsed = JSON.parse(fs.readFileSync(this.filePath, 'utf-8'));
      return sanitizeSessions(parsed?.sessions);
    } catch {
      return [];
    }
  }

  /** Escrita atômica best-effort (tmp + rename; fallback: escrita direta). */
  _write(sessions) {
    const payload = JSON.stringify({ sessions }, null, 2) + '\n';
    fs.mkdirSync(path.dirname(this.filePath), { recursive: true });
    const tmp = `${this.filePath}.${process.pid}.tmp`;
    try {
      fs.writeFileSync(tmp, payload, 'utf-8');
      fs.renameSync(tmp, this.filePath);
    } catch {
      try { fs.rmSync(tmp, { force: true }); } catch { /* best-effort */ }
      fs.writeFileSync(this.filePath, payload, 'utf-8');
    }
  }

  /** Remove sessões cujo heartbeat estourou o TTL (sessão morta sem Stop hook). */
  _pruneStale(sessions) {
    const cutoff = this.now() - this.ttlMs;
    return sessions.filter((s) => {
      const beat = Date.parse(s?.last_heartbeat ?? s?.started_at ?? '');
      return Number.isFinite(beat) && beat >= cutoff;
    });
  }

  /** @param {string} role @returns {Persona|null} */
  _personaByRole(role) {
    return this.personaSource.list().find((p) => p.role === role) ?? null;
  }

  /**
   * Registra a sessão e atribui persona via round-robin (idempotente: re-register
   * do mesmo id atualiza heartbeat e devolve a MESMA persona, `reused: true`).
   * Sem persona livre ⇒ `{ session: null, persona: null }` (fail-open, não lança).
   *
   * Roda inteiro dentro de UMA única aquisição de `withFileLock` — o lock não é
   * reentrante, então a lógica interna é um LAÇO (não recursão): o caso "persona
   * sumiu do config" não pode reentrar no mesmo lock (deadlock).
   *
   * `withFileLock` só cria o arquivo `.lock`, não o diretório pai — no first-run
   * (`.senescal/` ainda não existe) o `fs.openSync(lockPath, 'wx')` lançaria
   * ENOENT antes mesmo de tentar o lock. Garante o diretório ANTES de adquirir
   * o lock (mesma responsabilidade que `_write()` já tinha).
   *
   * `withFileLock` pode lançar (timeout esperando um lock preso — ex.: outro
   * processo crashou segurando a seção crítica). Esse método promete
   * "fail-open, não lança" (ver acima); o catch degrada pro MESMO shape do
   * caminho "sem persona livre" — nunca inventa identidade, nunca propaga a
   * exceção do lock pro chamador (review c1, issue #254).
   *
   * @param {string} sessionId
   * @param {{ provider?: string, worktreePath?: string|null }} [opts]
   * @returns {{ session: SessionRecord|null, persona: Persona|null, reused: boolean }}
   */
  register(sessionId, opts = {}) {
    fs.mkdirSync(path.dirname(this.filePath), { recursive: true });
    try {
      return withFileLock(this.filePath, () => this._registerLocked(sessionId, opts), this.lockOpts);
    } catch {
      return { session: null, persona: null, reused: false };
    }
  }

  /**
   * Corpo de `register()` — só deve ser chamado de DENTRO do lock de `this.filePath`.
   * @param {string} sessionId
   * @param {{ provider?: string, worktreePath?: string|null }} [opts]
   * @returns {{ session: SessionRecord|null, persona: Persona|null, reused: boolean }}
   */
  _registerLocked(sessionId, { provider = 'unknown', worktreePath = null } = {}) {
    const nowIso = new Date(this.now()).toISOString();
    let sessions = this._pruneStale(this._read());

    for (;;) {
      const existing = sessions.find((s) => s.id === sessionId);
      if (existing) {
        existing.last_heartbeat = nowIso;
        if (provider !== 'unknown') existing.provider = provider;
        if (worktreePath) existing.worktree_path = worktreePath;
        const persona = this._personaByRole(existing.persona);
        if (persona) {
          this._write(sessions);
          return { session: existing, persona, reused: true };
        }
        // Persona sumiu do config (renomeada/removida) → re-atribui do zero,
        // MESMO lock (era recursão; agora é o laço).
        sessions = sessions.filter((s) => s.id !== sessionId);
        continue;
      }

      const persona = this._assignFrom(sessions, provider);
      if (!persona) {
        // Mais sessões que personas: registra nada (não inventa identidade).
        this._write(sessions);
        return { session: null, persona: null, reused: false };
      }

      /** @type {SessionRecord} */
      const record = {
        id: sessionId,
        persona: persona.role,
        persona_name: persona.name,
        provider,
        worktree_path: worktreePath,
        started_at: nowIso,
        last_heartbeat: nowIso,
      };
      sessions.push(record);
      this._write(sessions);
      return { session: record, persona, reused: false };
    }
  }

  /**
   * Sessões VIVAS (poda de TTL aplicada à VIEW, sem escrever no disco — leitura
   * continua pura). Antes, só register/assignRoundRobin podavam: list/isActive
   * (o radar de `agent check session` e `sync session list`) mostravam sessão
   * morta como ativa para sempre se ninguém registrasse de novo.
   * @returns {SessionRecord[]}
   */
  list() {
    return this._pruneStale(this._read());
  }

  /** @param {string} sessionId @returns {boolean} — stale conta como inativa */
  isActive(sessionId) {
    return this.list().some((s) => s.id === sessionId);
  }

  /**
   * Remove a sessão (libera a persona para o próximo round-robin).
   * Read-modify-write sob o mesmo lock de `register()` (mesma classe de race
   * fechada ali; achado do review c1, issue #254). Sem laço/recursão — corpo
   * simples, só precisa da exclusão mútua.
   *
   * @param {string} sessionId
   * @returns {boolean} true se removeu; false se não existia (ou lock indisponível)
   */
  remove(sessionId) {
    // Mesmo cuidado do register(): o lock não cria o diretório pai.
    try { fs.mkdirSync(path.dirname(this.filePath), { recursive: true }); } catch { /* withFileLock/reporta abaixo */ }
    try {
      return withFileLock(this.filePath, () => this._removeLocked(sessionId), this.lockOpts);
    } catch {
      return false;
    }
  }

  /**
   * Corpo de `remove()` — só deve ser chamado de DENTRO do lock de `this.filePath`.
   * @param {string} sessionId
   * @returns {boolean}
   */
  _removeLocked(sessionId) {
    const sessions = this._read();
    const filtered = sessions.filter((s) => s.id !== sessionId);
    if (filtered.length === sessions.length) return false;
    this._write(filtered);
    return true;
  }

  /**
   * Primeira persona livre (não ativa no registry), na ordem do config.
   * Provider hint best-effort: persona livre com `preferred_provider` que casa
   * com o hint tem prioridade.
   * @param {string|null} [providerHint]
   * @returns {Persona|null}
   */
  assignRoundRobin(providerHint = null) {
    return this._assignFrom(this._pruneStale(this._read()), providerHint);
  }

  /** @param {SessionRecord[]} sessions @param {string|null} providerHint */
  _assignFrom(sessions, providerHint) {
    const inUse = new Set(sessions.map((s) => s.persona));
    const free = this.personaSource.list().filter((p) => !inUse.has(p.role));
    if (free.length === 0) return null;
    if (providerHint && providerHint !== 'unknown') {
      // Case-insensitive: config é YAML/JSON escrito à mão ('Anthropic' ≠ 'anthropic' não pode virar hint inútil).
      const hint = String(providerHint).toLowerCase();
      const preferred = free.find((p) => String(p.preferred_provider ?? '').toLowerCase() === hint);
      if (preferred) return preferred;
    }
    return free[0];
  }
}

// ─── Factory (wiring padrão para plugins do CLI) ─────────────────────────────

/** Caminho canônico do registry: `<worktree principal>/.senescal/sessions.json`. */
export function sessionsFilePath(rootPath) {
  return path.join(rootPath, '.senescal', 'sessions.json');
}

/**
 * Cria o registry padrão do projeto: personas de `config.agents.personas`,
 * arquivo em `<rootPath>/.senescal/sessions.json`.
 *
 * `rootPath` deve ser a worktree PRINCIPAL (decisão D-02: um repo, um registry —
 * todas as sessões/worktrees compartilham o mesmo arquivo). Os plugins resolvem
 * isso via `mainWorktreePath(ctx)`.
 *
 * @param {string} rootPath
 * @param {object} config — objeto de config do projeto (ctx.config)
 * @param {{ ttlMs?: number, now?: () => number }} [opts]
 * @returns {JsonFileSessionRegistry}
 */
export function createSessionRegistry(rootPath, config, opts = {}) {
  return new JsonFileSessionRegistry({
    filePath: sessionsFilePath(rootPath),
    personaSource: new ConfigPersonaSource(config),
    ...opts,
  });
}
