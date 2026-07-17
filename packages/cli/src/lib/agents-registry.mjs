/**
 * lib/agents-registry.mjs — Registro versionado de personas (TG-02, issue #173).
 *
 * Migra a FONTE PRIMÁRIA de `agents.personas` de dentro do bloco genérico
 * `.prismanage/config.json` para um arquivo dedicado e VERSIONADO —
 * `.prismanage/agents.json` — que fica sob controle do domínio `agent`, não
 * misturado ao config geral do projeto. `agents.personas` do config.json
 * continua funcionando como FALLBACK (emite 1 warning de depreciação por
 * processo), preservando 100% de backward-compat com projetos que ainda não
 * migraram — mesmo padrão de fallback+warning já usado por
 * lib/manage-config.mjs (manage.config.json legado → .prismanage/config.json).
 *
 * ── DESVIO DO SHAPE DESCRITO NA ISSUE (documentado, ver relatório do
 * implementador na issue #173) ──────────────────────────────────────────────
 * A issue #173 descreve o shape de `.prismanage/agents.json` como
 * `{ nome, papel, modelo, voice }`. O shape REAL já em uso neste repositório
 * (lib/personas.mjs, github/lib/github.mjs, agent/check/persona.mjs,
 * agent/check/roster.mjs, lib/models.mjs, test/personas.test.mjs) é
 * `{ name, title?, voice?, githubLogin?, tokenEnv?, email?, group?,
 * claudeAgent?, provider?, model? }` — nomes de campo em inglês/camelCase,
 * SEM um campo `modelo` central e obrigatório. `model`/`provider` já EXISTEM
 * como override OPCIONAL e raro (lib/models.mjs: "força model ID do papel,
 * bypassa alias"), mas a fonte PRIMÁRIA de papel→modelo continua sendo
 * ACTORS (github/lib/actors.mjs) — separação de responsabilidade documentada
 * explicitamente em lib/roster.mjs ("Persona NÃO é dona de modelo") e
 * reforçada pela spec docs/especificacoes/personas-registry/prd.md (draft,
 * mesmo dia), cujo não-objetivo explícito é "Não mudar agents.personas" e
 * "RoleSpec (capacidades, incl. modelo) e Persona (identidade) permanecem
 * complementares, nunca unificados". Por isso este módulo PRESERVA o shape
 * existente tal como está (campos extras inclusive) em vez de adotar
 * `{ nome, papel, modelo, voice }` — migrar o shape quebraria ~18 consumidores
 * (ver PRD linkado) sem necessidade para o objetivo real de TG-02 (mover o
 * ARQUIVO, não o formato).
 *
 * Camada 0: sem dependências internas de domínio (resolve o root sozinho,
 * mesmo padrão de manage-config.mjs/personas.mjs/roster.mjs) — importável
 * antes de qualquer config estar carregada.
 */

import nodePath from 'node:path';
import fsSync from 'node:fs';
import { resolveProjectRoot } from '../_engine/root.mjs';

const AGENTS_JSON_RELPATH = nodePath.join('.prismanage', 'agents.json');

// Warn de depreciação emitido no MÁXIMO 1x por processo (mesmo padrão de
// manage-config.mjs: _legacyWarnEmitted).
let _deprecationWarnEmitted = false;

function agentsJsonPath() {
  return nodePath.join(resolveProjectRoot(), AGENTS_JSON_RELPATH);
}

/**
 * Lê `.prismanage/agents.json` cru. `null` se o arquivo não existir
 * (fail-soft, mesmo comportamento de loadManageConfig para o config ausente).
 * Fail-loud (lança) se o arquivo existir mas for JSON inválido — evita
 * mascarar um arquivo versionado corrompido como "simplesmente ausente".
 *
 * @returns {{ personas?: Record<string, object> }|null}
 */
export function readAgentsJson() {
  const file = agentsJsonPath();
  if (!fsSync.existsSync(file)) return null;

  let raw;
  try {
    raw = fsSync.readFileSync(file, 'utf8');
  } catch (err) {
    throw new Error(`Nao foi possivel ler ${file}: ${err.message}`);
  }
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch (err) {
    throw new Error(`JSON invalido em ${file}: ${err.message}`);
  }
}

/**
 * Resolve o mapa de personas efetivo com a precedência:
 *
 *   1. `.prismanage/agents.json` (campo `personas`) — fonte primária,
 *      versionada, se o arquivo existir.
 *   2. `agents.personas` de `.prismanage/config.json` — fallback legado,
 *      emite warning de depreciação (1x/processo).
 *   3. `{}` — nenhuma das duas fontes configurada (comportamento atual
 *      preservado: single-identity).
 *
 * @param {Record<string, any>} [cfg] — manage.config.json já carregado
 *   (injetado pelo caller — mantém esta função pura o bastante para testar
 *   sem depender de loadManageConfig aqui dentro).
 * @returns {{ personas: Record<string, object>, source: 'agents.json'|'config.json'|'none' }}
 */
export function resolvePersonasSource(cfg = {}) {
  const fromFile = readAgentsJson();
  if (fromFile) {
    return { personas: fromFile.personas ?? {}, source: 'agents.json' };
  }

  const fromConfig = cfg?.agents?.personas;
  if (fromConfig && Object.keys(fromConfig).length > 0) {
    if (!_deprecationWarnEmitted) {
      _deprecationWarnEmitted = true;
      console.warn(
        '\x1b[33m[prismanage] agents.personas em .prismanage/config.json esta DEPRECIADO — ' +
        'migre para .prismanage/agents.json (arquivo versionado dedicado, campo "personas")\x1b[0m',
      );
    }
    return { personas: fromConfig, source: 'config.json' };
  }

  return { personas: {}, source: 'none' };
}

/** Reseta o flag de warning (só para testes hermeticos). */
export function resetAgentsRegistryWarn() {
  _deprecationWarnEmitted = false;
}
