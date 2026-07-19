/**
 * agent/lib/mailbox.mjs — Mailboxes por spoke (modelo hub-and-spoke, D-05).
 *
 * TG-01 (agent-comms/f1, issue #173). Cada spoke (papel/persona) tem um único
 * arquivo de mailbox em `.prismanage/agent-comms/<spoke>-inbox.md` — GITIGNORADO
 * (estado ephemeral de coordenação, nunca versionado). O hub (orquestrador)
 * escreve tarefas no mailbox do spoke; o spoke escreve o próprio resultado no
 * MESMO inbox. **Log de append atômico por linha — múltiplos escritores
 * seguros, SEM lock** (decisão P-02): o formato é append simples, uma linha
 * por mensagem; cada `appendFileSync` grava a linha COMPLETA numa única
 * chamada em modo append (no Windows, via FILE_APPEND_DATA), então escritas
 * concorrentes de hub e spoke na pior hipótese intercalam linhas inteiras —
 * nunca corrompem uma linha em progresso. Não há necessidade de lock de
 * arquivo para o caso de uso.
 *
 * Formato da linha (P-02 aceito, SEM schema estrito de 6 campos):
 *   `<timestamp ISO> | <de> | <tipo> | <conteúdo>\n`
 *
 * Âncora de path: SEMPRE a worktree PRINCIPAL (mainWorktreePath), nunca
 * `ctx.paths.root` diretamente — hub e spokes rodam em worktrees git
 * DIFERENTES (cada uma é um checkout físico distinto no disco); um mailbox
 * criado na worktree local de um spoke não seria visto pelo hub rodando de
 * outra worktree. Mesmo raciocínio já aplicado a `worktreesRoot()`/`.registry.json`
 * em ./worktree.mjs (ver `mainWorktreePath`, decisão D-02).
 *
 * Camada: agent/lib (mesmo nível de worktree.mjs/session.mjs) — consome
 * `mainWorktreePath` de worktree.mjs, sem duplicar a âncora (DRY).
 */

import fs from 'node:fs';
import path from 'node:path';
import { mainWorktreePath } from './worktree.mjs';

const COMMS_DIRNAME = 'agent-comms';
const INBOX_SUFFIX = '-inbox.md';
const SPOKE_NAME_RE = /^[a-z0-9][a-z0-9-]*$/;

/** Valida o nome do spoke (mesma convenção de agent/lib/worktree.mjs validateName). */
export function validateSpokeName(spoke) {
  if (!spoke) return 'Informe o nome do spoke (papel/persona). Ex.: implementor, pr-reviewer.';
  if (!SPOKE_NAME_RE.test(spoke)) {
    return 'Nome de spoke inválido. Use só letras minúsculas, números e hífen (ex.: pr-reviewer, spec-planner).';
  }
  return null;
}

/** Diretório raiz de todos os mailboxes: `<worktree-principal>/.prismanage/agent-comms/`. */
export function mailboxDir(ctx) {
  return path.join(mainWorktreePath(ctx), '.prismanage', COMMS_DIRNAME);
}

/** Caminho do mailbox de um spoke específico. Não garante que exista (ver ensureMailbox). */
export function mailboxPath(ctx, spoke) {
  return path.join(mailboxDir(ctx), `${spoke}${INBOX_SUFFIX}`);
}

/**
 * Factory (TG-01): garante que o mailbox do spoke exista — cria o diretório
 * `.prismanage/agent-comms/` e o arquivo vazio se ainda não existirem.
 * Idempotente: chamar de novo com o arquivo já existente não apaga conteúdo.
 *
 * @param {object} ctx
 * @param {string} spoke
 * @returns {string} caminho absoluto do mailbox
 * @throws {Error} se `spoke` for inválido
 */
export function ensureMailbox(ctx, spoke) {
  const err = validateSpokeName(spoke);
  if (err) throw new Error(err);

  const dir = mailboxDir(ctx);
  fs.mkdirSync(dir, { recursive: true });

  const file = mailboxPath(ctx, spoke);
  if (!fs.existsSync(file)) {
    fs.writeFileSync(file, '', 'utf-8');
  }
  return file;
}

/** Normaliza um campo para uma única linha (o formato é 1 mensagem = 1 linha). */
function oneLine(value) {
  return String(value ?? '').replace(/\r?\n/g, ' ').trim();
}

/**
 * Append simples de uma mensagem no mailbox do spoke (TG-01, AC-004..007).
 * SEM lock: cria o mailbox se faltar (factory) e faz 1 chamada atômica de
 * append. Formato: `timestamp | de | tipo | conteúdo`.
 *
 * @param {object} ctx
 * @param {string} spoke — dono do mailbox (destinatário)
 * @param {{ from: string, type: string, content?: string }} message
 * @returns {string} a linha efetivamente gravada (para log/debug)
 */
export function appendMessage(ctx, spoke, { from, type, content = '' } = {}) {
  if (!from) throw new Error('appendMessage: campo "from" é obrigatório');
  if (!type) throw new Error('appendMessage: campo "type" é obrigatório');

  const file = ensureMailbox(ctx, spoke);
  const line = `${new Date().toISOString()} | ${oneLine(from)} | ${oneLine(type)} | ${oneLine(content)}\n`;
  fs.appendFileSync(file, line, 'utf-8');
  return line;
}

/**
 * Parseia uma linha do mailbox em `{ timestamp, from, type, content }`.
 * Tolerante: linha sem os 4 campos (corrompida/editada à mão) vira `null`
 * (o caller filtra). `content` pode conter " | " literal — rejuntado.
 */
function parseLine(line) {
  const parts = line.split(' | ');
  if (parts.length < 4) return null;
  const [timestamp, from, type, ...rest] = parts;
  return { timestamp, from, type, content: rest.join(' | ') };
}

/**
 * Lê e parseia todas as mensagens do mailbox de um spoke, em ordem cronológica
 * (a ordem de escrita = ordem de leitura, já que é append-only).
 * Mailbox inexistente devolve `[]` (nunca lança).
 *
 * @param {object} ctx
 * @param {string} spoke
 * @returns {Array<{ timestamp: string, from: string, type: string, content: string }>}
 */
export function readMailbox(ctx, spoke) {
  const file = mailboxPath(ctx, spoke);
  if (!fs.existsSync(file)) return [];
  const raw = fs.readFileSync(file, 'utf-8');
  return raw.split(/\r?\n/).filter(Boolean).map(parseLine).filter(Boolean);
}

/**
 * Timestamp (ISO) da última mensagem do mailbox, ou `null` se vazio/inexistente.
 * Usado pelo AssignmentResolver (TG-03) como sinal de atividade de um spoke.
 *
 * @param {object} ctx
 * @param {string} spoke
 * @returns {string|null}
 */
export function lastActivity(ctx, spoke) {
  const messages = readMailbox(ctx, spoke);
  return messages.length ? messages[messages.length - 1].timestamp : null;
}

/**
 * Lista os spokes que já têm mailbox criado (nome do arquivo sem o sufixo
 * `-inbox.md`). Diretório inexistente devolve `[]` (nunca lança).
 *
 * @param {object} ctx
 * @returns {string[]}
 */
export function listMailboxes(ctx) {
  const dir = mailboxDir(ctx);
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir)
    .filter((f) => f.endsWith(INBOX_SUFFIX))
    .map((f) => f.slice(0, -INBOX_SUFFIX.length))
    .sort();
}
