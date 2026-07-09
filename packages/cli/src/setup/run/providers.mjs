/**
 * setup/run/providers — Ativa um provider de LLM (modo A) no .claude/ do projeto.
 *
 * Comando: prismanage setup run providers [--provider <id>] [--dry-run] [--overwrite]
 *
 * Modo A (Fase 1): UM provider por sessão. Os modelos variam por subagente via
 * ANTHROPIC_DEFAULT_FABLE/OPUS/SONNET/HAIKU_MODEL — cada subagente resolve o
 * próprio `model:` do frontmatter; CLAUDE_CODE_SUBAGENT_MODEL='inherit' garante
 * que o alias do subagente não seja sobrescrito.
 *
 * O que é gerado (NENHUM segredo em arquivo versionado):
 *   - .claude/providers/active.json  → marcador no-secret (provider/baseUrl/models)
 *   - .claude/settings.json (merge em `env`) → ANTHROPIC_BASE_URL + DEFAULT_*_MODEL
 *     (ANTHROPIC_AUTH_TOKEN/API_KEY NUNCA entram aqui — ficam no shell do usuário)
 *
 * Ao final, imprime o comando para exportar o token no shell:
 *   export ANTHROPIC_AUTH_TOKEN="$<apiKeyEnv>"
 *
 * Idempotente: merge raso em `env` (só adiciona chaves ausentes; --overwrite
 * força). --dry-run reporta sem escrever.
 */

import fsSync from 'node:fs';
import nodePath from 'node:path';
import { PACKAGE_ROOT } from '../../_engine/root.mjs';
import { loadManageConfig } from '#lib/manage-config';
import { resolveProvider } from '#lib/providers';
import {
  listProviders,
  resolveDefaultProvider,
  resolveSessionEnv,
} from '#lib/models';

const PRISMANAGE_VERSION = JSON.parse(
  fsSync.readFileSync(nodePath.join(PACKAGE_ROOT, 'package.json'), 'utf8'),
).version;

// Chaves secretas que JAMAIS entram em settings.json (ficam só no shell).
const SECRET_ENV_KEYS = new Set(['ANTHROPIC_AUTH_TOKEN', 'ANTHROPIC_API_KEY']);

/** Remove chaves secretas do bloco de sessão antes de virar snippet. */
function toSettingsEnv(sessionEnv) {
  const env = {};
  for (const [k, v] of Object.entries(sessionEnv)) {
    if (!SECRET_ENV_KEYS.has(k)) env[k] = v;
  }
  return env;
}

/**
 * Merge raso de `env` no settings alvo. Retorna { merged, set:[], kept:[] }.
 * Só define chaves ausentes, a menos de `overwrite`.
 */
function mergeEnv(target, envSnippet, overwrite) {
  const merged = { ...target, env: { ...(target.env || {}) } };
  const set = [];
  const kept = [];
  for (const [k, v] of Object.entries(envSnippet)) {
    if (overwrite || merged.env[k] === undefined) {
      merged.env[k] = v;
      set.push(k);
    } else {
      kept.push(k);
    }
  }
  return { merged, set, kept };
}

export default {
  name: 'setup-run-providers',
  description: 'Ativa um provider de LLM (modo A: um provider por sessão) no .claude/ do projeto',
  when: ['manual'],
  supports_dry_run: true,

  async run(ctx) {
    const { log, paths, args } = ctx;
    const dryRun = !!args.dryRun;
    const overwrite = args.flags?.overwrite === true;
    const config = loadManageConfig();
    const env = ctx.env ?? process.env;

    const providerId = args.flags?.provider || resolveDefaultProvider(config);
    const providers = listProviders(config);

    let provider;
    try {
      provider = resolveProvider(providerId, providers);
    } catch (e) {
      return {
        ok: false,
        message: e.message,
        fix_hint: `rode "prismanage agent check providers" para ver os disponíveis ou adicione um override em agents.providers`,
        details: [], steps: [], open_questions: [],
      };
    }

    // Bloco de sessão (pode conter token se a env estiver presente) → sanitiza.
    const sessionEnv = resolveSessionEnv(providerId, { config, env });
    const envSnippet = toSettingsEnv(sessionEnv);

    const providersDir = nodePath.join(paths.root, '.claude', 'providers');
    const activePath = nodePath.join(providersDir, 'active.json');
    const activeDoc = {
      provider: providerId,
      protocol: provider.protocol,
      baseUrl: provider.baseUrl,
      apiKeyEnv: provider.apiKeyEnv,
      models: provider.models,
      prismanage_version: PRISMANAGE_VERSION,
      generated_at: new Date().toISOString(),
    };

    const settingsPath = nodePath.join(paths.root, '.claude', 'settings.json');
    let target = {};
    if (fsSync.existsSync(settingsPath)) {
      try { target = JSON.parse(fsSync.readFileSync(settingsPath, 'utf8')); }
      catch {
        return { ok: false, message: `settings.json inválido em ${settingsPath}`, fix_hint: 'corrija o JSON e rode de novo', details: [], steps: [], open_questions: [] };
      }
    }
    const { merged, set, kept } = mergeEnv(target, envSnippet, overwrite);

    const wrote = [];
    const details = [];

    if (dryRun) {
      details.push(`[dry-run] escreveria ${nodePath.relative(paths.root, activePath)}`);
      if (set.length) details.push(`[dry-run] settings.json env: definiria ${set.join(', ')}`);
      if (kept.length) details.push(`[dry-run] settings.json env: manteria ${kept.join(', ')} (use --overwrite)`);
    } else {
      fsSync.mkdirSync(providersDir, { recursive: true });
      fsSync.writeFileSync(activePath, JSON.stringify(activeDoc, null, 2) + '\n', 'utf8');
      wrote.push(nodePath.relative(paths.root, activePath));

      if (set.length > 0 || !fsSync.existsSync(settingsPath)) {
        fsSync.mkdirSync(nodePath.dirname(settingsPath), { recursive: true });
        fsSync.writeFileSync(settingsPath, JSON.stringify(merged, null, 2) + '\n', 'utf8');
        wrote.push(nodePath.relative(paths.root, settingsPath));
      }
      if (set.length) details.push(`settings.json env: +${set.join(', ')}`);
      if (kept.length) details.push(`settings.json env: mantidos ${kept.join(', ')} (use --overwrite para forçar)`);
    }

    const keyPresent = !!env?.[provider.apiKeyEnv];
    const steps = [
      `# ative o token no shell (não fica no settings.json — segredo)`,
      `export ANTHROPIC_AUTH_TOKEN="$${provider.apiKeyEnv}"`,
      `export ANTHROPIC_API_KEY="$${provider.apiKeyEnv}"  # algumas versões leem este nome`,
      keyPresent
        ? `# ${provider.apiKeyEnv} já está presente neste ambiente ✔`
        : `# ⚠ ${provider.apiKeyEnv} NÃO está definido neste ambiente — exporte antes de abrir o Claude Code`,
    ];

    const prefix = dryRun ? '[dry-run] ' : '';
    if (!dryRun) log.info(`Provider "${providerId}" ativado em ${nodePath.join(paths.root, '.claude')}`);

    return {
      ok: true,
      dry_run: dryRun,
      message: `${prefix}provider "${providerId}" ativado (${provider.baseUrl ?? 'endpoint oficial'}); ` +
        `${set.length} env key(s) ${dryRun ? 'seriam definidas' : 'definidas'} no settings.json`,
      fix_hint: kept.length && !overwrite ? 'use --overwrite para sobrescrever as env keys mantidas' : null,
      details: [
        `baseUrl: ${provider.baseUrl ?? '(oficial Anthropic)'}`,
        `apiKeyEnv: ${provider.apiKeyEnv} (key ${keyPresent ? 'presente' : 'AUSENTE'} neste ambiente)`,
        `models: ${JSON.stringify(provider.models)}`,
        ...(wrote.length ? [`arquivos: ${wrote.join(', ')}`] : []),
        ...details,
      ],
      steps,
      open_questions: [],
      active: activeDoc,
    };
  },
};
