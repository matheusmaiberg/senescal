#!/usr/bin/env node
/**
 * session-rehydrate.mjs — Hook SessionStart (#1: "clear sem perda", multi-agente).
 *
 * Quando a sessao (re)inicia por /clear ou /compact — os eventos em que o
 * HISTORICO foi descartado — re-injeta PONTEIROS (estado + registro de agentes)
 * para o agente saber onde parou SEM custar 150k de contexto. ESCOPADO ao
 * branch/worktree: num branch de thread injeta o proximo passo DELE (do check
 * context); so no papel orquestrador (master/detached) injeta a fila global.
 * Assim N agentes paralelos nao recebem o mesmo ponteiro global errado.
 * Fonte de verdade = GitHub (via prismanage), nao a conversa.
 *
 * Ponteiros:
 *   1. Estado (check context, branch-scoped) — clear/compact.
 *   2. Roster de agentes ativos (voce e 1 de N) — clear/compact.
 *   3. Proximo da fila global — clear/compact, SO no orquestrador.
 *   4. Recursos novos em .claude/ (agents/skills/commands/hooks) — clear/compact
 *      E startup (quando ha novidade ou e a 1a vez). Ve `detectNewResources`.
 *
 * Recursos novos (#121 / EARS CAS-005,006,007): ao (re)iniciar, compara os
 * recursos presentes em .claude/{agents,skills,commands,hooks}/ contra o estado
 * em .claude/.agent-seen.json (array de "type:id"). Os ausentes sao anunciados
 * uma vez e entao registrados. Arquivo de estado ausente => 1a vez => anuncia
 * todos os atuais (baseline ruidosa controlada pela SEED commitada em
 * templates/claude/.agent-seen.json, instalada por `prismanage setup run claude`).
 *
 * Desacoplado: arquivo proprio, uma responsabilidade, roda ao lado do
 * session-guard sem depender dele. Fail-open: qualquer erro -> exit 0 silencioso.
 *
 * Funcoes puras (scanResources/diffNew/formatNewResources/...) sao exportadas e
 * testadas em packages/cli/test/session-rehydrate.test.mjs; o bloco de IO (stdin,
 * spawn do prismanage/git, process.exit) so roda quando o arquivo e o modulo
 * principal (isMain), mantendo o modulo importavel sem side-effects.
 */

import fs from 'node:fs';
import nodePath from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

// --- Localizacao (relativa ao proprio hook: <claudeDir>/hooks/session-rehydrate.mjs)
const HOOK_FILE = fileURLToPath(import.meta.url);
const CLAUDE_DIR = nodePath.resolve(nodePath.dirname(HOOK_FILE), '..');

// --- Tipos de recurso escaneados e onde vivem (relativo a CLAUDE_DIR).
// hooks sao .mjs (sem frontmatter) -> id = filename stem; os demais (.md) -> id
// do frontmatter `name:` com fallback ao stem.
const RESOURCE_TYPES = [
  { type: 'agent', rel: 'agents', ext: '.md' },
  { type: 'skill', rel: 'skills', ext: '.md' },
  { type: 'command', rel: 'commands', ext: '.md' },
  { type: 'hook', rel: 'hooks', ext: '.mjs' },
];
const SEEN_REL = '.agent-seen.json';

/**
 * Extrai `name:` do frontmatter YAML de um .md; fallback para o stem do arquivo.
 * Fail-open: qualquer erro de leitura devolve o fallback.
 */
export function extractName(filePath, fallback) {
  try {
    const m = fs.readFileSync(filePath, 'utf8').match(/^name:\s*(.+)$/m);
    if (m) return m[1].trim();
  } catch { /* fall through */ }
  return fallback;
}

/**
 * Extrai uma descricao curta do frontmatter `description:` (inline ou block
 * scalar `|`/`>`). Trunca para maxLen. undefined se nao houver.
 */
export function extractDesc(filePath, maxLen = 80) {
  try {
    const lines = fs.readFileSync(filePath, 'utf8').split(/\r?\n/);
    for (let i = 0; i < lines.length; i++) {
      const m = lines[i].match(/^description:\s*(.*)$/);
      if (!m) continue;
      const val = m[1].trim();
      let desc;
      if (val && val !== '|' && val !== '>') {
        desc = val.replace(/^['"]|['"]$/g, '').trim();
      } else {
        // Block scalar: primeira linha indentada nao-vazia apos o indicador.
        for (let j = i + 1; j < lines.length; j++) {
          const ln = lines[j];
          if (ln.trim() === '') continue;
          if (/^\S/.test(ln)) break; // desindentou -> proxima chave, fim do bloco
          desc = ln.trim();
          break;
        }
      }
      if (!desc) return undefined;
      return desc.length > maxLen ? desc.slice(0, maxLen - 1) + '…' : desc;
    }
  } catch { /* fail-open */ }
  return undefined;
}

/** Escaneia CLAUDE_DIR e devolve [{type, id, desc?}] de todos os recursos. */
export function scanResources(claudeDir) {
  const out = [];
  for (const { type, rel, ext } of RESOURCE_TYPES) {
    const dir = nodePath.join(claudeDir, rel);
    let files = [];
    try {
      files = fs.readdirSync(dir);
    } catch {
      continue; // diretorio ausente -> nada a anunciar deste tipo
    }
    for (const f of files) {
      if (!f.endsWith(ext)) continue;
      const full = nodePath.join(dir, f);
      const stem = f.slice(0, -ext.length);
      const id = type === 'hook' ? stem : extractName(full, stem);
      const desc = ext === '.md' ? extractDesc(full) : undefined;
      out.push({ type, id, desc });
    }
  }
  return out;
}

/** Chave canonica de um recurso no arquivo de estado: "type:id". */
export function seenKey(r) {
  return r.type + ':' + r.id;
}

/** Recursos de `resources` cuja chave nao esta em `seen` (array de "type:id"). */
export function diffNew(resources, seen) {
  const set = new Set((Array.isArray(seen) ? seen : []).filter((x) => typeof x === 'string'));
  return resources.filter((r) => !set.has(seenKey(r)));
}

/** Formata a linha de ponteiro a partir da lista de recursos a anunciar. */
export function formatNewResources(resources) {
  const parts = resources.map((r) => {
    const base = r.type + ':' + r.id;
    return r.desc ? base + ' (' + r.desc + ')' : base;
  });
  return 'Novos recursos disponíveis: ' + parts.join(', ');
}

/** Le o estado seen; lista vazia se ausente/invalido (fail-open). */
export function readSeen(seenFile) {
  try {
    const arr = JSON.parse(fs.readFileSync(seenFile, 'utf8'));
    return Array.isArray(arr) ? arr : [];
  } catch {
    return [];
  }
}

/** Escreve o estado seen (fail-open: exibicao ja ocorreu antes da escrita). */
export function writeSeen(seenFile, seen) {
  try {
    fs.writeFileSync(seenFile, JSON.stringify(seen, null, 2) + '\n', 'utf8');
  } catch { /* fail-open */ }
}

// prismanage global via PATH (string unica + shell:true = resolve .cmd no Windows).
function pm(sub) {
  const r = spawnSync('prismanage ' + sub, { shell: true, encoding: 'utf8', timeout: 20000 });
  return (r.stdout || '') + (r.stderr || '');
}

// git no cwd da sessao (resolve o branch/worktree ATUAL deste agente).
function git(args) {
  const r = spawnSync('git ' + args, { shell: true, encoding: 'utf8', timeout: 5000 });
  return (r.stdout || '').trim();
}

// --- Deteccao de recursos novos (#121). Devolve a string do ponteiro ('' se nada).
// Side-effect: persiste o estado seen atualizado quando anuncia something.
function detectNewResources() {
  try {
    const resources = scanResources(CLAUDE_DIR);
    const seenFile = nodePath.join(CLAUDE_DIR, SEEN_REL);
    const firstTime = !fs.existsSync(seenFile);
    const seen = readSeen(seenFile);
    const fresh = diffNew(resources, seen);
    const toAnnounce = firstTime ? resources : fresh;
    if (!toAnnounce.length) return '';
    const updated = new Set([...seen, ...toAnnounce.map(seenKey)]);
    writeSeen(seenFile, [...updated].sort());
    return formatNewResources(toAnnounce);
  } catch {
    return ''; // fail-open
  }
}

// So executa o ciclo de IO quando rodado como script (nao quando importado em teste).
const isMain = process.argv[1] === HOOK_FILE;

if (isMain) {
  try {
    const raw = fs.readFileSync(0, 'utf8');
    const input = raw ? JSON.parse(raw) : {};
    const source = String(input.source || '');
    const isRehydrate = source === 'clear' || source === 'compact';
    const isStartup = source === 'startup';
    if (!isRehydrate && !isStartup) process.exit(0);

    // Ponteiro 4: recursos novos — roda em clear/compact E startup (novidade/1a vez).
    const resourceMsg = detectNewResources();

    // startup NAO paga o custo dos fetchs de estado/roster/fila — so ponteiro de recursos.
    if (!isRehydrate) {
      if (resourceMsg) {
        process.stdout.write('🧭 [prismanage] Recursos novos em .claude/ — ' + resourceMsg + '\n');
      }
      process.exit(0);
    }

    // Papel deste agente: orquestrador (master ou detached HEAD) vs thread (qualquer
    // outro branch: agent/N, feat/issue-N, ...). Escopo do ponteiro depende disso.
    const branch = git('rev-parse --abbrev-ref HEAD');
    const isOrchestrator = branch === 'master' || branch === 'HEAD' || branch === '';

    // Ponteiro 1: estado — check context ja e branch-scoped pelo cwd (PR/review DESTE thread).
    let ctxMsg = '';
    try {
      ctxMsg = JSON.parse(pm('github check context --json')).results[0].message;
    } catch {
      /* degrade silencioso */
    }

    // Ponteiro 2: registro de agentes (voce e 1 de N) — SEMPRE, mata a colisao/confusao.
    let roster = '';
    try {
      const l = pm('agent check list').split(/\r?\n/);
      const summary = l.find((x) => x.includes('agente(s) ativo'));
      if (summary) roster = summary.replace(/^[\s✓•⚠]+/, '').trim();
    } catch {
      /* degrade silencioso */
    }

    // Ponteiro 3: proximo da FILA GLOBAL do milestone ativo — SO no papel orquestrador.
    // Num branch de thread o "proximo" vem do proprio check context (tem PR? review?),
    // NAO da fila global — senao N-1 agentes recebem o ponteiro global errado.
    let next = '';
    if (isOrchestrator) {
      try {
        const q = pm('github check queue');
        const line = q.split(/\r?\n/).find((x) => x.includes('próximo') || x.includes('proximo'));
        if (line) next = line.trim();
      } catch {
        /* degrade silencioso */
      }
    }

    if (!ctxMsg && !next && !roster && !resourceMsg) process.exit(0); // nada util -> silencio

    const role = isOrchestrator ? 'ORQUESTRADOR (master/detached)' : ('AGENTE do thread ' + branch);
    const lines = ['🧭 [prismanage] Re-hidratado apos ' + source + ' — papel: ' + role + ' (estado vem do GitHub):'];
    if (ctxMsg) lines.push('  • Estado: ' + ctxMsg);
    if (roster) lines.push('  • Agentes ativos: ' + roster);
    if (next) lines.push('  • ' + next);
    if (resourceMsg) lines.push('  • ' + resourceMsg);
    if (isOrchestrator) {
      lines.push('  • Orquestrador: NAO implemente aqui. Trabalho isolado em worktree via `prismanage agent sync start <issue>`.');
    } else {
      lines.push('  • Voce e dono deste thread — o proximo passo vem do Estado acima (sync pr/done). NAO pegue a fila global.');
    }
    process.stdout.write(lines.join('\n') + '\n');
  } catch {
    // fail-open: bug no hook nunca trava a sessao.
  }

  process.exit(0);
}
