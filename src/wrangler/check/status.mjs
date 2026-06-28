/**
 * wrangler/check/status — Diagnóstico completo dos ambientes wrangler.
 *
 * Comando: prismanage wrangler check status [--json]
 *
 * Lê app/wrangler.toml e reporta:
 *   - wrangler CLI instalado/autenticado
 *   - environments detectados (production, preview, dev)
 *   - vars e bindings por environment
 *   - URLs canônicas
 *   - sessão local (cache.json)
 */

import { parseWranglerToml, wranglerTomlPath, listEnvironments, deriveUrls, classifyVars, activeEnvFromBranch } from '../lib/env.mjs';
import { findWranglerAsync, whoamiAsync, detectLocalSession } from '../lib/wrangler.mjs';
import { currentBranch } from '../lib/git.mjs';

export default {
  name: 'wrangler-check-status',
  description: 'Diagnóstico dos ambientes wrangler (production, preview, dev) a partir do wrangler.toml',
  severity: 'warn',
  when: ['manual'],

  async run(ctx) {
    const { log, paths } = ctx;
    const appDir = paths.app;
    const tomlPath = wranglerTomlPath(appDir);

    const details = [];
    const openQuestions = [];

    // 1. wrangler.toml
    let config;
    try {
      config = parseWranglerToml(tomlPath);
      details.push(`✓ wrangler.toml: project "${config.name}"`);
    } catch (err) {
      return {
        ok: false,
        message: `Falha ao ler ${tomlPath}`,
        fix_hint: 'Verifique se app/wrangler.toml existe e é válido',
        details: [err.message],
        open_questions: [],
      };
    }

    // 2. wrangler CLI (paralelo: descoberta e sessão local; whoami depende do cmd)
    const [wr, session] = await Promise.all([
      findWranglerAsync(appDir),
      (async () => detectLocalSession())(),
    ]);

    if (!wr) {
      return {
        ok: false,
        message: 'wrangler CLI não encontrado',
        fix_hint: 'Instale globalmente: npm i -g wrangler (ou rode com deps instaladas em app/)',
        details: [...details, '✗ wrangler não instalado'],
        open_questions: [],
      };
    }
    details.push(`✓ wrangler ${wr.version}`);

    const authReal = await whoamiAsync(wr.cmd, appDir);

    if (authReal.ok) {
      const accountOk = config.account_id && authReal.account === config.account_id;
      details.push(`✓ autenticado${authReal.email ? ` (${authReal.email})` : ''}${authReal.account ? ` · account ${authReal.account}` : ''}`);
      if (config.account_id) {
        details.push(accountOk ? `✓ account bate com wrangler.toml` : `✗ account autenticada (${authReal.account}) ≠ wrangler.toml (${config.account_id})`);
      }
    } else {
      details.push('✗ wrangler não autenticado');
      openQuestions.push(session.note);
    }
    details.push(session.hasSession ? `✓ ${session.note}` : `• ${session.note}`);

    // 3. Environments
    const branch = currentBranch(paths.root);
    const activeEnv = activeEnvFromBranch(branch);
    const urls = deriveUrls(config, branch);
    const envs = listEnvironments(config);

    const environments = envs.map((env) => {
      const vars = classifyVars(env.vars);
      return {
        name: env.name,
        active: env.name === activeEnv,
        url: urls[env.name] || '',
        vars_count: Object.keys(env.vars).length,
        build_time_vars: vars.buildTime,
        runtime_vars: vars.runtime,
        bindings: {
          kv: env.kv.map((b) => ({ binding: b.binding, id: b.id, preview_id: b.preview_id })),
          r2: env.r2.map((b) => ({ binding: b.binding, bucket_name: b.bucket_name, preview_bucket_name: b.preview_bucket_name })),
        },
      };
    });

    // Adiciona dev local como ambiente sintético
    environments.push({
      name: 'dev',
      active: activeEnv === 'dev',
      url: urls.dev,
      vars_count: 0,
      build_time_vars: [],
      runtime_vars: [],
      bindings: { kv: [], r2: [] },
      note: 'Ambiente local do wrangler pages dev (porta padrão 8788)',
    });

    // Tabela human-readable
    details.push('');
    details.push('Ambientes:');
    for (const env of environments) {
      const marker = env.active ? '→' : ' ';
      details.push(`  ${marker} ${env.name.padEnd(10)} ${env.url}`);
      details.push(`      vars: ${env.vars_count} (${env.build_time_vars.length} build-time, ${env.runtime_vars.length} runtime)`);
      for (const b of env.bindings.kv) details.push(`      KV ${b.binding}: ${b.id}${b.preview_id ? ` / preview ${b.preview_id}` : ''}`);
      for (const b of env.bindings.r2) details.push(`      R2 ${b.binding}: ${b.bucket_name}${b.preview_bucket_name ? ` / preview ${b.preview_bucket_name}` : ''}`);
    }
    details.push(`\nBranch atual: ${branch} · ambiente ativo: ${activeEnv}`);

    const allOk = authReal.ok && (!config.account_id || authReal.account === config.account_id);

    return {
      ok: allOk,
      message: allOk
        ? `wrangler ok · ${environments.length} ambientes detectados (${activeEnv} ativo)`
        : 'wrangler com pendências de autenticação/configuração',
      fix_hint: allOk ? null : 'Rode `wrangler login` na conta correta ou verifique app/wrangler.toml',
      details,
      open_questions: openQuestions,
      meta: {
        wrangler_version: wr.version,
        authenticated: authReal.ok,
        account_id: authReal.account || null,
        session: { has_session: session.hasSession, path: session.path },
        branch,
        active_environment: activeEnv,
        environments,
      },
    };
  },
};
