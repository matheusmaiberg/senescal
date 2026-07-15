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
import { mergeManagedEnv, toSettingsEnv } from '#lib/provider-env';
import { resolveProvider } from '#lib/providers';
import {
  listProviders,
  resolveDefaultProvider,
  resolveSessionEnv,
} from '#lib/models';
import { formatEnvSource } from '../../lib/env-loader.mjs';

const PRISMANAGE_VERSION = JSON.parse(
  fsSync.readFileSync(nodePath.join(PACKAGE_ROOT, 'package.json'), 'utf8'),
).version;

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
      contextWindow: provider.contextWindow ?? null,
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
    const { merged, set, removed, kept } = mergeManagedEnv(target, envSnippet, { overwrite });

    const wrote = [];
    const details = [];

    if (dryRun) {
      details.push(`[dry-run] escreveria ${nodePath.relative(paths.root, activePath)}`);
      if (set.length) details.push(`[dry-run] settings.json env: definiria ${set.join(', ')}`);
      if (removed.length) details.push(`[dry-run] settings.json env: removeria (stale) ${removed.join(', ')}`);
      if (kept.length) details.push(`[dry-run] settings.json env: manteria ${kept.join(', ')}`);
    } else {
      fsSync.mkdirSync(providersDir, { recursive: true });
      fsSync.writeFileSync(activePath, JSON.stringify(activeDoc, null, 2) + '\n', 'utf8');
      wrote.push(nodePath.relative(paths.root, activePath));

      if (set.length > 0 || removed.length > 0 || !fsSync.existsSync(settingsPath)) {
        fsSync.mkdirSync(nodePath.dirname(settingsPath), { recursive: true });
        fsSync.writeFileSync(settingsPath, JSON.stringify(merged, null, 2) + '\n', 'utf8');
        wrote.push(nodePath.relative(paths.root, settingsPath));
      }
      if (set.length) details.push(`settings.json env: +${set.join(', ')}`);
      if (removed.length) details.push(`settings.json env: removidas (stale) ${removed.join(', ')}`);
      if (kept.length) details.push(`settings.json env: mantidas ${kept.join(', ')}`);
    }

    const keyPresent = !!env?.[provider.apiKeyEnv];
    const keySource = formatEnvSource(ctx.envSources?.[provider.apiKeyEnv] ?? null);
    const steps = [
      `# ative o token no shell (não fica no settings.json — segredo)`,
      `export ANTHROPIC_AUTH_TOKEN="$${provider.apiKeyEnv}"`,
      `export ANTHROPIC_API_KEY="$${provider.apiKeyEnv}"  # algumas versões leem este nome`,
      keyPresent
        ? `# ${provider.apiKeyEnv} presente (${keySource}) ✔`
        : `# ⚠ ${provider.apiKeyEnv} NÃO está definido — adicione ao .env global do prismanage, ao .env do projeto ou exporte no shell antes de abrir o Claude Code`,
    ];

    const prefix = dryRun ? '[dry-run] ' : '';
    if (!dryRun) log.info(`Provider "${providerId}" ativado em ${nodePath.join(paths.root, '.claude')}`);

    return {
      ok: true,
      dry_run: dryRun,
      message: `${prefix}provider "${providerId}" ativado (${provider.baseUrl ?? 'endpoint oficial'}); ` +
        `${set.length} env key(s) ${dryRun ? 'seriam definidas' : 'definidas'} no settings.json`,
      fix_hint: null,
      details: [
        `baseUrl: ${provider.baseUrl ?? '(oficial Anthropic)'}`,
        `apiKeyEnv: ${provider.apiKeyEnv} (key ${keyPresent ? `presente: ${keySource}` : 'AUSENTE'})`,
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
