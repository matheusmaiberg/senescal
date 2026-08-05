/**
 * setup/run/claude — Provisiona a integração Claude Code do prismanage num projeto.
 *
 * Comando: prismanage setup run claude [--dry-run] [--overwrite]
 *
 * O pacote do CLI (bin/src/hooks) NÃO carrega os recursos do Claude Code
 * (subagentes, slash command, skills, workflows, hooks anti-colisão) — eles
 * vivem em `.claude/`. Este plugin copia o subconjunto PORTÁVEL desses recursos
 * (de templates/claude/, tokenizados) para o `.claude/` do projeto alvo,
 * substituindo os placeholders a partir do manage.config.json:
 *   {{REPO}}      → `${repo.owner}/${repo.name}`
 *   {{OWNER}}     → repo.owner
 *   {{REPO_NAME}} → repo.name
 *
 * WORKDIR não é mais um token substituído aqui: os docs/workflows copiados
 * resolvem a raiz do worktree principal em RUNTIME (`git worktree list
 * --porcelain`, 1ª entrada) — bakear paths.root travaria o path a uma
 * máquina/worktree específica (ver issue #69).
 *
 * Idempotente: pula arquivos que já existem (a menos de --overwrite). O
 * settings.json do Claude é MESCLADO (só adiciona os hooks do prismanage —
 * session-guard/session-rehydrate/pretool-guard/pretool-prismanage-lock/
 * pretool-package-manager/posttool-clear-hint — sem clobberar hooks
 * existentes). --dry-run reporta o que faria sem escrever nada.
 *
 * Pré-requisito: os hooks invocam o comando `prismanage` via PATH (spawnSync
 * com shell:true) — o CLI precisa estar resolvível globalmente na máquina
 * (`npm install -g prismanage` ou, a partir do monorepo, `cd packages/cli &&
 * npm link`). NÃO é um vendoring dentro do projeto alvo. Ver `prismanage
 * setup check cli`. Fora do escopo (não portável): agentes específicos de
 * projeto (ex.: revisores de conteúdo).
 */

import fsSync from 'node:fs';
import nodePath from 'node:path';
import { spawnSync } from 'node:child_process';
import { PACKAGE_ROOT } from '../../_engine/root.mjs';
import { generateClaudeIndices } from '../lib/claude-index.mjs';
import { loadManageConfig } from '#lib/manage-config';
import { mergeManagedEnv, toSettingsEnv } from '#lib/provider-env';
import { resolveProvider } from '#lib/providers';
import { getRosterEntry, findRoleByClaudeAgent } from '#lib/roster';
import {
  listProviders,
  resolveDefaultProvider,
  resolveRoleModel,
  resolveSessionEnv,
} from '#lib/models';
import { provisionVsCodeProfiles } from '../../lib/vscode-profiles.mjs';
import { provisionTimezone } from '#lib/timezone';
import { renderPersonas } from '../lib/personas-renderer.mjs';
import { _clearCache as _clearPersonasCache } from '#lib/personas-loader';

const TEMPLATES_DIR = nodePath.join(PACKAGE_ROOT, 'templates', 'claude');
const SETTINGS_SNIPPET = 'settings.snippet.json';

/** Versão do pacote — carimbada no frontmatter dos agents ({{PRISMANAGE_VERSION}})
 *  para detecção de staleness (instalado × template) no re-install. */
const PRISMANAGE_VERSION = JSON.parse(
  fsSync.readFileSync(nodePath.join(PACKAGE_ROOT, 'package.json'), 'utf8'),
).version;

/** Lista recursiva de arquivos (relativos a `dir`). */
function listFiles(dir, base = dir, acc = []) {
  for (const entry of fsSync.readdirSync(dir, { withFileTypes: true })) {
    const full = nodePath.join(dir, entry.name);
    if (entry.isDirectory()) listFiles(full, base, acc);
    else acc.push(nodePath.relative(base, full).split(nodePath.sep).join('/'));
  }
  return acc;
}

/** Substitui os tokens {{REPO}}/{{OWNER}}/{{REPO_NAME}}/{{PRISMANAGE_VERSION}}. */
function applyTokens(content, subs) {
  return content
    .replace(/\{\{REPO\}\}/g, subs.REPO)
    .replace(/\{\{OWNER\}\}/g, subs.OWNER)
    .replace(/\{\{REPO_NAME\}\}/g, subs.REPO_NAME)
    .replace(/\{\{PRISMANAGE_VERSION\}\}/g, subs.PRISMANAGE_VERSION);
}

/** Extrai {version, revision} do frontmatter de um recurso versionado (agent).
 *  `null` se o recurso não declara versão. */
function frontmatterVersion(content) {
  const version = content.match(/^prismanage_version:\s*(.+)$/m)?.[1]?.trim();
  if (!version) return null;
  const rev = content.match(/^agent_revision:\s*(\d+)/m)?.[1];
  return { version, revision: rev ? Number(rev) : 1 };
}

/** Papel dono de agents/<claudeAgent>.md; null = rel não é um agent mapeado no roster. */
function roleForAgentFile(rel) {
  const m = /^agents\/([^/]+)\.md$/.exec(rel);
  return m ? findRoleByClaudeAgent(m[1]) : null;
}

/** Cor do roster para um recurso agents/<claudeAgent>.md; null = não é agent mapeado. */
export function rosterColorFor(rel) {
  const role = roleForAgentFile(rel);
  return role ? getRosterEntry(role).color : null;
}

/** Divergência de cor instalado × roster: "agents/x.md (atual → esperada)" ou null. */
export function colorDriftOf(rel, installedContent) {
  const expected = rosterColorFor(rel);
  if (!expected) return null;
  const installed = installedContent.match(/^color:\s*(.+)$/m)?.[1]?.trim() ?? null;
  return installed === expected ? null : `${rel} (${installed ?? 'sem cor'} → ${expected})`;
}

/** Model configurado (agents.personas.<role>.model) para o agent; null = sem pin.
 *  `resolveRoleModel` chama `resolveProvider` incondicionalmente (mesmo sem
 *  nenhum model explícito) — um `agents.defaultProvider` mal configurado não
 *  pode derrubar o loop de provisionamento inteiro por causa desta função
 *  opt-in; a validação fail-loud de provider já existe em outro caminho
 *  (`run()`, quando `defaultProvider !== 'anthropic'`). */
export function modelPinFor(rel, cfg) {
  const role = roleForAgentFile(rel);
  if (!role) return null;
  try { return resolveRoleModel(role, { config: cfg }).model; }
  catch { return null; }
}

/** Insere `model: <modelId>` logo após a linha `color:`, preservando o
 *  terminador de linha original (CRLF nos templates reais); null/ausente =
 *  não mexe (sem pin). */
export function applyModelLine(content, modelId) {
  if (!modelId) return content;
  return content.replace(/^(color:.*?)(\r?\n)/m, (_, line, eol) => `${line}${eol}model: ${modelId}${eol}`);
}

/** Divergência de model instalado × config esperada: "agents/x.md (atual → esperada)" ou null. */
export function modelDriftOf(rel, installedContent, cfg) {
  const expected = modelPinFor(rel, cfg);
  const installed = installedContent.match(/^model:\s*(.+)$/m)?.[1]?.trim() ?? null;
  return installed === expected ? null : `${rel} (${installed ?? 'sem pin'} → ${expected ?? 'sem pin'})`;
}

/** Todos os `command` de hook dentro de um bloco de evento (p/ dedupe). */
function commandsOf(entry) {
  return (entry?.hooks || []).map(h => h.command).filter(Boolean);
}

/** Os hooks copiados chamam `prismanage` via PATH (shell:true) — sem isso
 *  resolvível globalmente, eles carregam mas rodam mudos (fail-open). Avisa
 *  já no provisionamento, que é o melhor momento pra pegar isso. */
function isPrismanageOnPath() {
  const r = spawnSync('prismanage --version', { shell: true, encoding: 'utf8', timeout: 5000 });
  return !r.error && r.status === 0 && !!r.stdout;
}

/**
 * Mescla os hooks do snippet no settings do alvo. Só adiciona blocos cujo
 * `command` ainda não exista naquele evento (idempotente). Retorna
 * { merged, added: [{event, command}] }.
 */
function mergeSettings(target, snippet) {
  const merged = { ...target };
  merged.hooks = { ...(target.hooks || {}) };
  const added = [];
  for (const [event, blocks] of Object.entries(snippet.hooks || {})) {
    const existing = merged.hooks[event] ? [...merged.hooks[event]] : [];
    const existingCmds = new Set(existing.flatMap(commandsOf));
    for (const block of blocks) {
      const cmds = commandsOf(block);
      if (cmds.some(c => existingCmds.has(c))) continue; // já presente
      existing.push(block);
      cmds.forEach(c => { existingCmds.add(c); added.push({ event, command: c }); });
    }
    merged.hooks[event] = existing;
  }
  return { merged, added };
}

export default {
  name: 'setup-run-claude',
  description: 'Provisiona a integração Claude Code (agentes, command, skills, workflows, hooks) no .claude/ do projeto',
  when: ['manual'],
  supports_dry_run: true,

  async run(ctx) {
    const { log, paths, args } = ctx;
    const dryRun = !!args.dryRun;
    const overwrite = args.flags?.overwrite === true;
    const vscodeSetup = args.flags?.vscode === true;

    if (!fsSync.existsSync(TEMPLATES_DIR)) {
      return {
        ok: false,
        message: `Templates não encontrados em ${TEMPLATES_DIR}`,
        fix_hint: 'o pacote do CLI está incompleto — reinstale/atualize o prismanage',
        details: [], steps: [], open_questions: [],
      };
    }

    const cfg = loadManageConfig();
    const owner = cfg.repo?.owner || '';
    const name = cfg.repo?.name || '';
    const subs = {
      REPO: owner && name ? `${owner}/${name}` : '',
      OWNER: owner,
      REPO_NAME: name,
      PRISMANAGE_VERSION,
    };

    const warnings = [];
    if (!owner || !name) {
      warnings.push('repo.owner/repo.name ausentes em .prismanage/config.json — {{REPO}} ficará vazio nos recursos (preencha e rode de novo com --overwrite).');
    }
    if (!dryRun && !isPrismanageOnPath()) {
      warnings.push(
        '`prismanage` não resolve no PATH desta máquina — os hooks recém-instalados ' +
        '(session-guard/session-rehydrate/pretool-guard/pretool-prismanage-lock/' +
        'pretool-package-manager) vão rodar mudos até isso ser corrigido: ' +
        'pnpm add -g prismanage (ou, no monorepo, cd packages/cli && pnpm link --global). ' +
        'Rode "prismanage setup check cli" pra confirmar.'
      );
    }

    // -------------------------------------------------------------------------
    // VS Code: perfis de terminal multi-provider (opt-in via --vscode)
    // -------------------------------------------------------------------------
    let vscodeMsg = null;
    let vscodeProfilesAdded = [];
    let vscodeBindingsAdded = [];
    if (vscodeSetup) {
      const providers = listProviders(cfg);
      const providerIds = Object.keys(providers);
      try {
        const vscodeResult = provisionVsCodeProfiles(providerIds, { dryRun });
        vscodeProfilesAdded = vscodeResult.profilesAdded;
        vscodeBindingsAdded = vscodeResult.bindingsAdded;
        vscodeMsg = dryRun
          ? `VS Code: adicionaria ${vscodeProfilesAdded.length} perfis e ${vscodeBindingsAdded.length} atalhos`
          : `VS Code: ${vscodeProfilesAdded.length} perfis e ${vscodeBindingsAdded.length} atalhos provisionados`;
      } catch (e) {
        warnings.push(`VS Code: não foi possível provisionar perfis — ${e.message}`);
        vscodeMsg = `VS Code: falha ao provisionar (${e.message})`;
      }
    }

    // Personas: fonte da verdade em templates/claude/personas/ (F3).
    // O renderer resolve extends, aplica tokens/cor/model e grava em .claude/agents/.
    const personasDir = nodePath.join(TEMPLATES_DIR, 'personas');
    const agentsOutDir = nodePath.join(paths.root, '.claude', 'agents');
    const personasResult = await renderPersonas({
      personasDir,
      outputDir: agentsOutDir,
      subs,
      cfg,
      dryRun,
      overwrite,
    });
    _clearPersonasCache();

    // agents/ (congelado na F3, removido na F5): NÃO copiar mais.
    // personas/: delegado ao renderPersonas() acima.
    const files = listFiles(TEMPLATES_DIR).filter(f =>
      f !== SETTINGS_SNIPPET &&
      !f.startsWith('agents/') &&
      !f.startsWith('personas/'),
    );
    const created = [...personasResult.created];
    const skipped = [...personasResult.skipped];
    const stale = []; // recursos versionados (agents) instalados fora de data vs o template
    const colorDrift = []; // agents instalados com color ≠ roster (AP-008)
    const driftModel = []; // agents instalados com model ≠ agents.personas.<role>.model (MP-002)
    colorDrift.push(...(personasResult.colorDrift || []));
    driftModel.push(...(personasResult.driftModel || []));

    for (const rel of files) {
      const dst = nodePath.join(paths.root, '.claude', rel);
      const exists = fsSync.existsSync(dst);
      if (exists && !overwrite) {
        skipped.push(rel);
        // Staleness: só recursos versionados (agents). Compara instalado × template.
        const tplV = frontmatterVersion(fsSync.readFileSync(nodePath.join(TEMPLATES_DIR, rel), 'utf8'));
        const installedContent = fsSync.readFileSync(dst, 'utf8');
        if (tplV) {
          const instV = frontmatterVersion(installedContent);
          const want = `${subs.PRISMANAGE_VERSION}#${tplV.revision}`;
          const have = instV ? `${instV.version}#${instV.revision}` : 'sem-versão';
          if (have !== want) stale.push(`${rel} (${have} → ${want})`);
        }
        const drift = colorDriftOf(rel, installedContent);
        if (drift) colorDrift.push(drift);
        const modelDrift = modelDriftOf(rel, installedContent, cfg);
        if (modelDrift) driftModel.push(modelDrift);
        continue;
      }
      if (dryRun) { created.push(rel + (exists ? ' (sobrescreveria)' : '')); continue; }
      let content = applyTokens(fsSync.readFileSync(nodePath.join(TEMPLATES_DIR, rel), 'utf8'), subs);
      const color = rosterColorFor(rel);
      if (color) content = content.replace(/\{\{AGENT_COLOR\}\}/g, color);
      if (content.includes('{{AGENT_COLOR}}')) {
        return {
          ok: false,
          message: `${rel}: token {{AGENT_COLOR}} sem entrada correspondente no roster (packages/cli/src/lib/roster.mjs)`,
          fix_hint: 'adicione o agent ao ROSTER (lib/roster.mjs) com a cor esperada, ou remova o token do template',
          details: [], steps: [], open_questions: [],
        };
      }
      content = applyModelLine(content, modelPinFor(rel, cfg));
      fsSync.mkdirSync(nodePath.dirname(dst), { recursive: true });
      fsSync.writeFileSync(dst, content, 'utf8');
      created.push(rel);
    }

    // Merge do settings.json do Claude (só os hooks do prismanage).
    const snippet = JSON.parse(fsSync.readFileSync(nodePath.join(TEMPLATES_DIR, SETTINGS_SNIPPET), 'utf8'));
    const settingsPath = nodePath.join(paths.root, '.claude', 'settings.json');
    let settingsMsg;
    let target = {};
    if (fsSync.existsSync(settingsPath)) {
      try { target = JSON.parse(fsSync.readFileSync(settingsPath, 'utf8')); }
      catch { return { ok: false, message: `settings.json inválido em ${settingsPath}`, fix_hint: 'corrija o JSON e rode de novo', details: [], steps: [], open_questions: [] }; }
    }
    let { merged, added } = mergeSettings(target, snippet);

    // Provider ativo (modo A): só mescla `env` quando o projeto optou por um
    // provider não-oficial. Segredos nunca entram (toSettingsEnv). Provider
    // inválido bloqueia (fail-loud, mesma postura de `setup run providers`).
    const defaultProvider = resolveDefaultProvider(cfg);
    let envAdded = [];
    let envRemoved = [];
    if (defaultProvider !== 'anthropic') {
      let providers;
      try {
        providers = listProviders(cfg);
        resolveProvider(defaultProvider, providers); // throw se desconhecido
      } catch (e) {
        return {
          ok: false,
          message: `defaultProvider "${defaultProvider}" inválido: ${e.message}`,
          fix_hint: 'ajuste agents.defaultProvider/agents.providers ou rode "prismanage agent check providers"',
          details: [], steps: [], open_questions: [],
        };
      }
      const snippetEnv = toSettingsEnv(resolveSessionEnv(defaultProvider, { config: cfg }));
      const r = mergeManagedEnv(merged, snippetEnv, { overwrite });
      merged = r.merged;
      envAdded = r.set;
      envRemoved = r.removed;
    }

    if (added.length === 0 && envAdded.length === 0 && envRemoved.length === 0) {
      settingsMsg = 'settings.json: hooks do prismanage já presentes (nada a mesclar)';
    } else if (dryRun) {
      const parts = [];
      if (added.length) parts.push(`${added.length} hook(s) — ${added.map(a => a.event).join(', ')}`);
      if (envAdded.length) parts.push(`env: ${envAdded.join(', ')}`);
      if (envRemoved.length) parts.push(`env (remove stale): ${envRemoved.join(', ')}`);
      settingsMsg = `settings.json: adicionaria ${parts.join(' + ')}`;
    } else {
      fsSync.mkdirSync(nodePath.dirname(settingsPath), { recursive: true });
      fsSync.writeFileSync(settingsPath, JSON.stringify(merged, null, 2) + '\n', 'utf8');
      const parts = [];
      if (added.length) parts.push(`+${added.length} hook(s) do prismanage (${added.map(a => a.event).join(', ')})`);
      if (envAdded.length) parts.push(`env provider "${defaultProvider}": ${envAdded.join(', ')}`);
      if (envRemoved.length) parts.push(`env (remove stale): ${envRemoved.join(', ')}`);
      settingsMsg = `settings.json: ${parts.join(' + ') || 'sem mudanças'}`;
    }

    // -------------------------------------------------------------------------
    // Índices consolidados: agents.md e claude.md (auto-detect a partir dos
    // templates; derivados — sempre regenerados, salvo em dry-run).
    // -------------------------------------------------------------------------
    const indexResult = generateClaudeIndices({
      templatesDir: TEMPLATES_DIR,
      root: paths.root,
      subs,
      dryRun,
      overwrite,
    });
    const agentsRel = nodePath.relative(paths.root, indexResult.agents.path).split(nodePath.sep).join('/');
    const claudeRel = nodePath.relative(paths.root, indexResult.claude.path).split(nodePath.sep).join('/');
    const indexMsg = dryRun
      ? `índices: adicionaria ${agentsRel} e ${claudeRel}`
      : `índices: ${agentsRel} e ${claudeRel} regenerados`;

    // -------------------------------------------------------------------------
    // Fuso horário (desacoplado): carimba env.TZ no settings.local.json — camada
    // MÁQUINA-local do Claude Code, jamais no settings.json compartilhado (não
    // vaza o fuso de um dev para o time). Toda a lógica vive em lib/timezone.mjs.
    // -------------------------------------------------------------------------
    let tzMsg = null;
    try {
      const tz = provisionTimezone(paths.root, { dryRun, overwrite });
      if (!tz.tz) {
        tzMsg = 'fuso: runtime não resolveu um fuso IANA — env.TZ não definido';
      } else if (tz.changed) {
        tzMsg = `${dryRun ? '[dry-run] ' : ''}settings.local.json: env.TZ = ${tz.value}`;
      } else {
        tzMsg = `settings.local.json: env.TZ já = ${tz.value} (mantido)`;
      }
    } catch (e) {
      warnings.push(`fuso: não foi possível provisionar env.TZ — ${e.message}`);
      tzMsg = `fuso: falha ao provisionar (${e.message})`;
    }

    // Falhas de persona (ex.: {{AGENT_COLOR}} sem roster) bloqueiam o provisionamento
    if (personasResult.errors.length > 0) {
      const first = personasResult.errors[0];
      return {
        ok: false,
        message: `persona ${first.persona}: ${first.message}`,
        fix_hint: 'adicione o agent ao ROSTER (lib/roster.mjs) com a cor esperada, ou remova o token do template',
        details: personasResult.errors.map(e => `persona ${e.persona}: ${e.message}`),
        steps: [],
        open_questions: [],
      };
    }

    // Falhas de persona (ex.: {{AGENT_COLOR}} sem roster) bloqueiam o provisionamento
    if (personasResult.errors.length > 0) {
      const first = personasResult.errors[0];
      return {
        ok: false,
        message: `persona ${first.persona}: ${first.message}`,
        fix_hint: 'adicione o agent ao ROSTER (lib/roster.mjs) com a cor esperada, ou remova o token do template',
        details: personasResult.errors.map(e => `persona ${e.persona}: ${e.message}`),
        steps: [],
        open_questions: [],
      };
    }
    const prefix = dryRun ? '[dry-run] ' : '';
    if (!dryRun) log.info(`Recursos Claude provisionados em ${nodePath.join(paths.root, '.claude')}`);

    return {
      ok: true,
      dry_run: dryRun,
      message: `${prefix}${created.length} arquivo(s) ${dryRun ? 'seriam criados' : 'criados'}, ${skipped.length} pulado(s); ${settingsMsg}; ${indexMsg}`,
      fix_hint: stale.length
        ? `${stale.length} agent(s) desatualizado(s) vs a versão ${subs.PRISMANAGE_VERSION} do CLI — rode com --overwrite para atualizar`
        : (colorDrift.length
          ? `${colorDrift.length} agent(s) com cor divergente do roster — rode com --overwrite para atualizar`
          : (driftModel.length
            ? `${driftModel.length} agent(s) com model divergente da config — rode com --overwrite para atualizar`
            : (skipped.length && !overwrite ? 'use --overwrite para sobrescrever os pulados' : (warnings[0] || null)))),
      details: [
        ...(created.length ? [`criados: ${created.join(', ')}`] : []),
        ...(skipped.length ? [`pulados (já existem): ${skipped.join(', ')}`] : []),
        ...(stale.length ? [`⚠️ desatualizados (instalado ≠ template): ${stale.join(', ')}`] : []),
        ...(colorDrift.length ? [`⚠️ cor divergente do roster: ${colorDrift.join(', ')}`] : []),
        ...(driftModel.length ? [`⚠️ model divergente da config: ${driftModel.join(', ')}`] : []),
        settingsMsg,
        indexMsg,
        ...(vscodeMsg ? [vscodeMsg] : []),
        ...(tzMsg ? [tzMsg] : []),
        `substituições: REPO=${subs.REPO || '(vazio)'}`,
        'lembrete: os hooks invocam o comando `prismanage` via PATH — garanta o CLI instalado globalmente (pnpm add -g prismanage ou pnpm link --global)',
        ...warnings,
      ],
      steps: [],
      open_questions: [],
    };
  },
};
