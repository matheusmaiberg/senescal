/**
 * wrangler/sync/deploy — Deploy determinístico para Cloudflare Pages.
 *
 * Comando: prismanage wrangler sync deploy [--env production|preview] [--dry-run]
 *
 * Regras:
 *   - production: só a partir da branch master
 *   - preview: qualquer branch, usa [env.preview.vars]
 *   - sempre exige app/dist existente
 */

import { existsSync } from 'node:fs';
import nodePath from 'node:path';
import { parseWranglerToml, wranglerTomlPath, activeEnvFromBranch } from '../lib/env.mjs';
import { findWrangler, buildDeployArgs, spawnWrangler } from '../lib/wrangler.mjs';
import { currentBranch } from '../lib/git.mjs';

export default {
  name: 'wrangler-sync-deploy',
  description: 'Deploy para Cloudflare Pages no ambiente correto',
  when: ['manual'],
  supports_dry_run: true,

  async run(ctx) {
    const { log, paths, args } = ctx;
    const appDir = paths.app;
    const { dryRun } = args;
    const envArg = args.flags.env;

    // 1. Valida wrangler.toml
    let config;
    try {
      config = parseWranglerToml(wranglerTomlPath(appDir));
    } catch (err) {
      return { ok: false, message: `Falha ao ler wrangler.toml: ${err.message}` };
    }

    if (!config.name) {
      return { ok: false, message: 'project name não encontrado no wrangler.toml' };
    }

    // 2. Valida wrangler CLI
    const wr = findWrangler(appDir);
    if (!wr) {
      return { ok: false, message: 'wrangler CLI não encontrado', fix_hint: 'npm i -g wrangler' };
    }

    // 3. Determina branch e environment
    const branch = currentBranch(paths.root);
    const inferredEnv = activeEnvFromBranch(branch);
    const env = envArg || inferredEnv;

    if (env === 'production' && branch !== 'master') {
      return {
        ok: false,
        message: `Deploy de production só permitido a partir da branch master (atual: ${branch})`,
        fix_hint: 'Faça checkout de master ou use --env preview',
      };
    }

    // 4. Valida dist/
    const distDir = config.pages_build_output_dir || 'dist';
    const fullDistDir = nodePath.join(appDir, distDir);
    if (!existsSync(fullDistDir)) {
      return {
        ok: false,
        message: `Diretório de build não encontrado: ${fullDistDir}`,
        fix_hint: `Rode o build primeiro (ex: npm run build em app/)`,
      };
    }

    const deployArgs = buildDeployArgs(wr, {
      dir: fullDistDir,
      projectName: config.name,
      branch,
      env: env === 'production' ? undefined : env,
    });

    if (dryRun) {
      return {
        ok: true,
        dry_run: true,
        message: '[dry-run] wrangler pages deploy',
        details: [
          `project: ${config.name}`,
          `branch:  ${branch}`,
          `env:     ${env}`,
          `dist:    ${fullDistDir}`,
          `command: ${wr.program} ${deployArgs.join(' ')}`,
        ],
      };
    }

    // 5. Confirmação interativa para production
    if (env === 'production') {
      log.warn('Deploy de PRODUÇÃO detectado.');
      log.warn(`Branch: ${branch} · Project: ${config.name}`);
      // Em ambiente não-TTY, prossegue; em TTY, o wrangler mesmo pode pedir confirmação.
    }

    log.info(`Executando deploy (${env})…`);
    log.info(`${wr.program} ${deployArgs.join(' ')}`);

    const child = spawnWrangler(wr, deployArgs.slice(wr.hasPrefix ? 3 : 0), appDir);
    return new Promise((resolve) => {
      child.once('error', (err) => {
        resolve({ ok: false, message: `Deploy ${env} falhou: ${err.message}` });
      });
      child.once('close', (code) => {
        if (code === 0) {
          resolve({
            ok: true,
            message: `Deploy ${env} concluído para ${config.name}`,
            details: [`branch: ${branch}`, `env: ${env}`, `dist: ${fullDistDir}`],
          });
        } else {
          resolve({ ok: false, message: `Deploy ${env} falhou (status ${code})` });
        }
      });
    });
  },
};
