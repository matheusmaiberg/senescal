/**
 * agent/sync/ide-editor.mjs — Detecção e abertura de editores IDE.
 *
 * ## Arquitetura (desacoplamento pragmático)
 *
 * 1. **Dados puros** — EDITORS: catálogo de editores conhecidos.
 * 2. **Funções puras** — detectEditor / buildOpenCommand: zero I/O,
 *    testáveis com ProcessPort mock.
 * 3. **Adapter** — defaultProcessPort em ide-ports.mjs (re-exportado aqui p/ compat).
 * 4. **I/O** — openEditor: compõe detect + build + spawn.
 *
 * Ports & adapters funcional (sem classes): typedef JSDoc + factory.
 *
 * severity: 'error'  ·  when: ['manual']
 */

// ─── Types ────────────────────────────────────────────────────────────────

/**
 * @typedef {Object} EditorSpec
 * @property {string} name   — Nome legível (ex.: 'VS Code').
 * @property {string} binary — Binário no PATH (ex.: 'code').
 * @property {string[]} args — Args extras antes do path (ex.: []).
 * @property {string} [key]  — Chave no catálogo (ex.: 'vscode').
 */

/**
 * @typedef {Object} SpawnResult
 * @property {boolean} ok — Sucesso do spawn.
 * @property {string} [message] — Mensagem de erro se ok=false.
 */

/** @typedef {import('./ide-ports.mjs').ProcessPort} ProcessPort */

// ─── Adapter re-export (fonte única em ide-ports.mjs) ────────────────────

export { defaultProcessPort } from '../sync/ide-ports.mjs';
import { defaultProcessPort } from '../sync/ide-ports.mjs';

// ─── Catálogo (dados puros) ───────────────────────────────────────────────

/** Editores conhecidos — ordem define prioridade de auto-detect. */
export const EDITORS = {
  vscode:   { name: 'VS Code',   binary: 'code',     args: [] },
  cursor:   { name: 'Cursor',    binary: 'cursor',   args: [] },
  codium:   { name: 'VSCodium',  binary: 'codium',   args: [] },
  idea:     { name: 'IntelliJ',  binary: 'idea',     args: [] },
  webstorm: { name: 'WebStorm',  binary: 'webstorm', args: [] },
};

// ─── Pure functions ───────────────────────────────────────────────────────

/**
 * Detecta o primeiro editor disponível no PATH (via ProcessPort.which).
 * Ordem: segue a ordem do catálogo EDITORS.
 * Retorna EditorSpec com `key` preenchida, ou null se nenhum encontrado.
 *
 * @param {ProcessPort} processPort
 * @returns {EditorSpec|null}
 */
export function detectEditor(processPort) {
  for (const [key, spec] of Object.entries(EDITORS)) {
    const resolved = processPort.which(spec.binary);
    if (resolved) {
      return { ...spec, key };
    }
  }
  return null;
}

/**
 * Monta o comando de abertura para um editor + worktree path.
 * Pura — não executa nada.
 *
 * @param {EditorSpec} spec
 * @param {string} wtPath
 * @returns {{ cmd: string, args: string[] }}
 */
export function buildOpenCommand(spec, wtPath) {
  return {
    cmd: spec.binary,
    args: [...spec.args, wtPath],
  };
}

/**
 * Resolve um nome de editor para EditorSpec.
 * Case-insensitive. Retorna null se nome desconhecido.
 *
 * @param {string} name
 * @returns {EditorSpec|null}
 */
export function resolveEditorName(name) {
  const key = name.toLowerCase();
  const entry = EDITORS[key];
  if (!entry) return null;
  return { ...entry, key };
}

// ─── I/O ──────────────────────────────────────────────────────────────────

/**
 * Abre o editor na worktree. Auto-detect se `editorName` for null/undefined.
 *
 * @param {string} wtPath — Path absoluto da worktree.
 * @param {string|null} [editorName] — Nome do editor (ex.: 'cursor'). Null = auto-detect.
 * @param {ProcessPort} [processPort] — Porta injetável (default: defaultProcessPort).
 * @returns {{ opened: boolean, editor: EditorSpec|null, fallback: boolean, message: string }}
 */
export function openEditor(wtPath, editorName = null, processPort) {
  const port = processPort ?? defaultProcessPort();
  let spec = null;

  if (editorName) {
    spec = resolveEditorName(editorName);
    if (!spec) {
      return {
        opened: false, editor: null, fallback: false,
        message: `Editor "${editorName}" não conhecido. Disponíveis: ${Object.keys(EDITORS).join(', ')}`,
      };
    }
  } else {
    spec = detectEditor(port);
  }

  if (!spec) {
    return {
      opened: false, editor: null, fallback: true,
      message: `Nenhum editor detectado — abra manualmente: ${wtPath}`,
    };
  }

  const { cmd, args } = buildOpenCommand(spec, wtPath);
  const spawnResult = port.spawn(cmd, args);
  if (!spawnResult.ok) {
    return {
      opened: false, editor: spec, fallback: false,
      message: `Falha ao abrir ${spec.name}: ${spawnResult.message}`,
    };
  }
  return {
    opened: true, editor: spec, fallback: false,
    message: `${spec.name} aberto em ${wtPath}`,
  };
}
