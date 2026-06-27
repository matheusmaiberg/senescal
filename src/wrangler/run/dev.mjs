/**
 * wrangler/run/dev — Inicia wrangler pages dev de forma padronizada.
 *
 * Comando: prismanage wrangler run dev [--env <env>] [--port <port>] [--local] [--dry-run]
 *
 * Espelha o comportamento do wrangler CLI puro, mas garante:
 *   - executa de app/
 *   - usa o environment correto do wrangler.toml
 *   - compatível entre VSCode terminal, wrangler puro e prismanage
 */

import { parseWranglerToml, wranglerTomlPath, activeEnvFromBranch } from '../lib/env.mjs';
import { findWrangler, buildDevCommand, spawnWrangler } from '../lib/wrangler.mjs';
import { currentBranch } from '../lib/git.mjs';

export default {
  name: 'wrangler-run-dev',
  description: 'Inicia wrangler pages dev no ambiente correto do wrangler.toml',
  when: ['manual'],
  supports_dry_run: true,

  async run(ctx) {
    const { log, paths, args } = ctx;
    const appDir = paths.app;
    const { dryRun } = args;
    const envFlag = args.flags.env;
    const port = args.flags.port;
    const local = args.flags.local === true;

    // 1. Valida wrangler.toml
    let config;
    try {
      config = parseWranglerToml(wranglerTomlPath(appDir));
    } catch (err) {
      return { ok: false, message: `Falha ao ler wrangler.toml: ${err.message}` };
    }

    // 2. Valida wrangler CLI
    const wr = findWrangler(appDir);
    if (!wr) {
      return { ok: false, message: 'wrangler CLI não encontrado', fix_hint: 'npm i -g wrangler' };
    }

    // 3. Determina environment
    const branch = currentBranch(paths.root);
    const inferredEnv = activeEnvFromBranch(branch) === 'production' ? undefined : 'preview';
    const env = envFlag || inferredEnv;

    // 4. Garante dist/
    const distDir = config.pages_build_output_dir || 'dist';
    const fullDistDir = `${appDir}/${distDir}`.replace(/\\/g, '/');

    const command = buildDevCommand(wr.cmd, {
      dir: fullDistDir,
      env,
      port,
      local,
    });

    if (dryRun) {
      return {
        ok: true,
        dry_run: true,
        message: '[dry-run] wrangler pages dev',
        details: [
          `project: ${config.name}`,
          `branch:  ${branch}`,
          `env:     ${env || '(top-level / production)'}`,
          `port:    ${port || '(wrangler default 8788)'}`,
          `local:   ${local ? 'sim' : 'não'}`,
          `command: ${command}`,
        ],
      };
    }

    log.info(`Iniciando wrangler pages dev (${env || 'production'})…`);
    log.info(`Comando: ${command}`);

    // 5. Executa interativamente (herda stdio)
    const child = spawnWrangler(wr.cmd, ['pages', 'dev', fullDistDir, ...(env ? ['--env', env] : []), ...(port ? ['--port', String(port)] : []), ...(local ? ['--local'] : [])], appDir);

    return new Promise((resolve) => {
      child.on('close', (code) => {
        resolve({
          ok: code === 0,
          message: `wrangler pages dev encerrou (exit ${code ?? 'signal'})`,
        });
      });
    });
  },
};
