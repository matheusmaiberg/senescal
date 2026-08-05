/**
 * setup/lib/personas-renderer.mjs — Orquestra load → resolve → render → grava
 * personas em `.claude/agents/`.
 *
 * Pipeline por persona concreta:
 *   1. loadPersona (frontmatter parseado) — via personas-loader
 *   2. resolvePersona (merge de extends, se houver) — via personas-resolver
 *   3. Serializa pra markdown (frontmatter + body)
 *   4. Aplica tokens ({{REPO}}, {{AGENT_COLOR}}, {{PRISMANAGE_VERSION}})
 *   5. Aplica cor do roster (substitui {{AGENT_COLOR}} pelo valor do papel)
 *   6. Aplica model pin (insere `model: <id>` após `color:` se configurado)
 *   7. Grava em `<outputDir>/<name>.md`
 *
 * Bases (`_base/*`) NÃO são gravadas — são só templates de herança.
 */

import fsSync from 'node:fs';
import nodePath from 'node:path';
import {
  loadPersona,
  listConcretePersonas,
  loadAllPersonas,
} from '#lib/personas-loader';
import { resolvePersona } from '#lib/personas-resolver';
import {
  rosterColorFor,
  modelPinFor,
  applyModelLine,
  colorDriftOf,
  modelDriftOf,
} from '../run/claude.mjs';

/**
 * Serializa um persona resolvida ({ meta, body }) de volta pra markdown.
 * Frontmatter com tokens {{AGENT_COLOR}}/{{PRISMANAGE_VERSION}} ainda presentes
 * — o renderer aplica tokens DEPOIS de serializar.
 *
 * Formato gerado:
 *   ---
 *   name: <name>
 *   description: |\n    <line1>\n    <line2>
 *   color: {{AGENT_COLOR}}
 *   tools: ["a", "b", "c"]
 *   prismanage_version: {{PRISMANAGE_VERSION}}
 *   agent_revision: <N>
 *   ---
 *   <body>
 */
export function serializePersona({ meta, body }) {
  const lines = ['---'];
  // Ordem canônica do frontmatter
  const orderedKeys = ['name', 'description', 'color', 'tools', 'prismanage_version', 'agent_revision'];
  const emitted = new Set();
  for (const key of orderedKeys) {
    if (!(key in meta)) continue;
    lines.push(serializeField(key, meta[key]));
    emitted.add(key);
  }
  // Demais campos (ex.: `extends` já foi removido pelo resolver)
  for (const [key, value] of Object.entries(meta)) {
    if (emitted.has(key)) continue;
    if (value === undefined) continue;
    lines.push(serializeField(key, value));
  }
  lines.push('---');
  lines.push('');
  lines.push(body || '');
  return lines.join('\n');
}

function serializeField(key, value) {
  if (value == null) return `${key}:`;
  if (typeof value === 'string') {
    // Multi-line → usa `|`
    if (value.includes('\n')) {
      const indented = value.split('\n').map(l => `  ${l}`).join('\n');
      return `${key}: |\n${indented}`;
    }
    // String com caracteres especiais → quoted
    if (value.includes(':') || value.includes('#') || value.startsWith('[')) {
      return `${key}: "${value.replace(/"/g, '\\"')}"`;
    }
    return `${key}: ${value}`;
  }
  if (Array.isArray(value)) {
    return `${key}: ${JSON.stringify(value)}`;
  }
  return `${key}: ${value}`;
}

/**
 * Substitui os tokens {{REPO}}/{{OWNER}}/{{REPO_NAME}}/{{PRISMANAGE_VERSION}}.
 * Idêntica à applyTokens de claude.mjs, exposta aqui pra evitar dependência
 * circular (claude.mjs → renderer → claude.mjs).
 */
function applyTokens(content, subs) {
  return content
    .replace(/\{\{REPO\}\}/g, subs.REPO)
    .replace(/\{\{OWNER\}\}/g, subs.OWNER)
    .replace(/\{\{REPO_NAME\}\}/g, subs.REPO_NAME)
    .replace(/\{\{PRISMANAGE_VERSION\}\}/g, subs.PRISMANAGE_VERSION);
}

/**
 * Renderiza todas as personas concretas do diretório e grava em outputDir.
 *
 * @param {object} opts
 * @param {string} opts.personasDir — diretório fonte (templates/claude/personas)
 * @param {string} opts.outputDir — diretório destino (.claude/agents)
 * @param {object} opts.subs — substituições de token (REPO, OWNER, REPO_NAME, PRISMANAGE_VERSION)
 * @param {object} [opts.cfg] — manage config (pra model pin)
 * @param {boolean} [opts.dryRun=false]
 * @param {boolean} [opts.overwrite=false]
 * @returns {{ created: string[], skipped: string[], errors: Array<{persona: string, message: string}> }}
 */
export async function renderPersonas({ personasDir, outputDir, subs, cfg, dryRun = false, overwrite = false }) {
  const created = [];
  const skipped = [];
  const errors = [];
  const colorDrift = [];
  const driftModel = [];

  if (!fsSync.existsSync(personasDir)) {
    return { created, skipped, errors };
  }

  // Pré-carrega todas as personas (inclui bases)
  const allPersonas = await loadAllPersonas(personasDir);
  const concreteNames = await listConcretePersonas(personasDir);

  for (const name of concreteNames) {
    try {
      const raw = await loadPersona(name, personasDir);
      const resolved = resolvePersona(raw, allPersonas);
      const serialized = serializePersona(resolved);
      let content = applyTokens(serialized, subs);

      // Aplica cor do roster (substitui {{AGENT_COLOR}}). O rel no roster é
      // `agents/<claudeAgent>.md` — a persona concreta vira esse agent.
      const agentRel = `agents/${name}.md`;
      const color = rosterColorFor(agentRel);
      if (color) {
        content = content.replace(/\{\{AGENT_COLOR\}\}/g, color);
      }
      if (content.includes('{{AGENT_COLOR}}')) {
        errors.push({
          persona: name,
          message: `token {{AGENT_COLOR}} sem entrada correspondente no roster (packages/cli/src/lib/roster.mjs)`,
        });
        continue;
      }

      // Aplica model pin (agents.personas.<role>.model)
      content = applyModelLine(content, modelPinFor(agentRel, cfg));

      const dst = nodePath.join(outputDir, `${name}.md`);
      const exists = fsSync.existsSync(dst);
      if (exists && !overwrite) {
        skipped.push(name);
        // Drift detection: compara instalado × esperado (cor e model)
        const installedContent = fsSync.readFileSync(dst, 'utf8');
        const agentRel = `agents/${name}.md`;
        const cDrift = colorDriftOf(agentRel, installedContent);
        if (cDrift) colorDrift.push(cDrift);
        const mDrift = modelDriftOf(agentRel, installedContent, cfg);
        if (mDrift) driftModel.push(mDrift);
        continue;
      }
      if (dryRun) {
        created.push(name + (exists ? ' (sobrescreveria)' : ''));
        continue;
      }

      fsSync.mkdirSync(nodePath.dirname(dst), { recursive: true });
      fsSync.writeFileSync(dst, content, 'utf8');
      created.push(name);
    } catch (e) {
      errors.push({ persona: name, message: e.message });
    }
  }

  return { created, skipped, errors, colorDrift, driftModel };
}
