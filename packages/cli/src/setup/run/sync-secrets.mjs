/**
 * setup/run/sync-secrets — Sincroniza secrets entre Cloudflare (Wrangler),
 * GitHub (repository environments) e Coolify (resource env vars).
 *
 * Comando:
 *   prismanage setup run sync-secrets [--from env|github] [--target all|wrangler|github|coolify]
 *                                     [--env <producao|encenacao|desenvolvimento>] [--apply]
 *
 * Modo plano por padrao. Com --apply executa as operacoes.
 *
 * --from env (default):
 *   Le CLOUDFLARE_API_TOKEN, CLOUDFLARE_ACCOUNT_ID, COOLIFY_API_TOKEN e
 *   COOLIFY_BASE_URL do .env; descobre PB_URL e DATABASE_URL no Coolify.
 *   Target padrao: wrangler,github,coolify.
 *
 * --from github:
 *   Le os 6 secrets de process.env (tipicamente injetados pelo GitHub Actions).
 *   Target padrao: wrangler,coolify (GitHub e a fonte).
 *
 * Nunca loga valores de secrets.
 */

import { loadManageConfig } from '#lib/manage-config';
import { runOut } from '../../lib/run.mjs';
import { findWranglerBinary, wranglerArgs } from '../../lib/wrangler.mjs';
import {
  getProjectByName,
  listProjectResources,
  findResourceByType,
  getDatabaseDetails,
  buildPostgresUrl,
  getResourceUrl,
  bulkUpdateEnvVars,
} from '../../lib/coolify.mjs';
import {
  ensureGitHubEnvironment,
  githubSecretCommand,
  setGitHubSecret,
} from '../../lib/github-secrets.mjs';

const WRANGLER_TIMEOUT = 60_000;
const COOLIFY_TIMEOUT = 20_000;
const GH_TIMEOUT = 15_000;

const WRANGLER_ENVS = ['producao', 'encenacao', 'desenvolvimento'];

const SECRET_KEYS = [
  'CLOUDFLARE_API_TOKEN',
  'CLOUDFLARE_ACCOUNT_ID',
  'COOLIFY_API_TOKEN',
  'COOLIFY_BASE_URL',
  'PB_URL',
  'DATABASE_URL',
];

function getInfraConfig() {
  const cfg = loadManageConfig() || {};
  const infra = cfg.infra || {};
  const coolify = infra.coolify || {};
  const github = infra.github || {};
  const repoName = cfg.repo?.name || '';
  const owner = cfg.repo?.owner || '';
  return {
    projectName: coolify.projectName || repoName,
    repo: { owner, repo: repoName },
    coolify: {
      environments: coolify.environments || {},
      resourceNames: {
        pocketbase: ['pocketbase', 'pb'],
        database: ['postgres', 'postgresql', 'db', 'database'],
        ...(coolify.resourceNames || {}),
      },
    },
    github: {
      environments: github.environments || {},
    },
  };
}

function normalizeWranglerEnv(name) {
  if (!name) return WRANGLER_ENVS;
  if (WRANGLER_ENVS.includes(name)) return [name];
  return [];
}

function parseTargets(raw, source) {
  const defaultTargets = source === 'github'
    ? new Set(['wrangler', 'coolify'])
    : new Set(['wrangler', 'github', 'coolify']);

  if (!raw || raw === 'all') return defaultTargets;

  const requested = new Set(String(raw).split(',').map((s) => s.trim()).filter(Boolean));
  for (const t of requested) {
    if (!['wrangler', 'github', 'coolify'].includes(t)) {
      throw new Error(`target invalido: ${t}`);
    }
  }
  return requested;
}

function validateLocalEnv() {
  const errors = [];
  const baseUrl = process.env.COOLIFY_BASE_URL || '';
  const token = process.env.COOLIFY_API_TOKEN || '';
  const cfToken = process.env.CLOUDFLARE_API_TOKEN || '';
  const cfAccount = process.env.CLOUDFLARE_ACCOUNT_ID || '';

  if (!baseUrl) errors.push('COOLIFY_BASE_URL não definido');
  if (!token) errors.push('COOLIFY_API_TOKEN não definido');
  if (!cfToken) errors.push('CLOUDFLARE_API_TOKEN não definido');
  if (!cfAccount) errors.push('CLOUDFLARE_ACCOUNT_ID não definido');

  return {
    ok: errors.length === 0,
    errors,
    baseUrl: baseUrl.replace(/\/$/, ''),
    token,
    cfToken,
    cfAccount,
  };
}

function validateGithubEnv() {
  const errors = [];
  const secrets = {};
  for (const key of SECRET_KEYS) {
    const value = process.env[key];
    if (!value) errors.push(`${key} não definido`);
    else secrets[key] = value;
  }
  return { ok: errors.length === 0, errors, secrets };
}

async function resolveSecretsFromEnv(cfg, env) {
  const secrets = {
    CLOUDFLARE_API_TOKEN: env.cfToken,
    CLOUDFLARE_ACCOUNT_ID: env.cfAccount,
    COOLIFY_API_TOKEN: env.token,
    COOLIFY_BASE_URL: env.baseUrl,
  };

  const projectResult = await getProjectByName(cfg.projectName, env.token, env.baseUrl);
  if (!projectResult.ok) {
    return { ok: false, error: projectResult.error };
  }
  const projectUuid = projectResult.project.uuid;

  const allResources = {};
  const problems = [];

  for (const envName of WRANGLER_ENVS) {
    const coolifyEnvName = cfg.coolify.environments[envName] || envName;
    const resourcesResult = await listProjectResources(projectUuid, coolifyEnvName, env.token, env.baseUrl);
    if (!resourcesResult.ok) {
      problems.push(`${envName}: falha ao listar recursos (${resourcesResult.error})`);
      continue;
    }
    allResources[envName] = resourcesResult.resources;

    const pbResource = findResourceByType(resourcesResult.resources, cfg.coolify.resourceNames.pocketbase);
    const dbResource = findResourceByType(resourcesResult.resources, cfg.coolify.resourceNames.database);

    if (pbResource) {
      const urlResult = getResourceUrl(pbResource);
      if (urlResult.ok) secrets[`PB_URL_${envName}`] = urlResult.url;
      else problems.push(`${envName}: PocketBase sem FQDN`);
    } else {
      problems.push(`${envName}: PocketBase não encontrado`);
    }

    if (dbResource) {
      const dbDetails = await getDatabaseDetails(dbResource.uuid, env.token, env.baseUrl);
      if (dbDetails.ok) {
        const urlResult = buildPostgresUrl(dbDetails.details);
        if (urlResult.ok) secrets[`DATABASE_URL_${envName}`] = urlResult.url;
        else problems.push(`${envName}: detalhes do PostgreSQL incompletos`);
      } else {
        problems.push(`${envName}: não conseguiu ler detalhes do PostgreSQL`);
      }
    } else {
      problems.push(`${envName}: PostgreSQL não encontrado`);
    }
  }

  return { ok: problems.length === 0 || Object.keys(allResources).length > 0, secrets, allResources, problems };
}

function resolveSecretsFromGithub(cfg) {
  const { ok, errors, secrets } = validateGithubEnv();
  if (!ok) return { ok: false, errors };

  // No modo github, os valores já vêm por ambiente via env var; replicamos para todos os environments.
  const perEnv = {};
  for (const envName of WRANGLER_ENVS) {
    perEnv[envName] = { ...secrets };
  }
  return { ok: true, perEnv };
}

function wranglerCommand(wrangler, envName, key) {
  const prefix = wrangler?.hasPrefix ? 'npx --no-install wrangler' : 'wrangler';
  return `${prefix} secret put ${key} --env ${envName}`;
}

function applyWranglerSecret(wrangler, envName, key, value, cwd) {
  runOut(wrangler.program, wranglerArgs(['secret', 'put', key, '--env', envName], wrangler.hasPrefix), {
    cwd,
    timeout: WRANGLER_TIMEOUT,
    input: value,
  });
}

function applyCoolifyEnvVars(resources, variables, token, baseUrl) {
  const results = [];
  for (const resource of resources) {
    const r = bulkUpdateEnvVars(resource.uuid, resource.kind, variables, token, baseUrl);
    results.push({ resource, ...r });
  }
  return results;
}

export default {
  name: 'setup-run-sync-secrets',
  description: 'Sincroniza secrets entre Wrangler, GitHub environments e Coolify',
  when: ['manual'],
  supports_dry_run: true,

  async run(ctx) {
    const { log, args, paths } = ctx;
    const source = args?.flags?.from === 'github' ? 'github' : 'env';
    const apply = args?.flags?.apply === true;
    const selectedEnv = args?.flags?.env || '';
    const envsToProcess = normalizeWranglerEnv(selectedEnv);

    if (envsToProcess.length === 0) {
      return {
        ok: false,
        message: `Environment Wrangler inválido: ${selectedEnv}`,
        fix_hint: `use --env ${WRANGLER_ENVS.join('|')} ou omita para processar todos`,
      };
    }

    let targets;
    try {
      targets = parseTargets(args?.flags?.target, source);
    } catch (e) {
      return { ok: false, message: e.message };
    }

    const cfg = getInfraConfig();
    if (!cfg.projectName) {
      return {
        ok: false,
        message: 'Nome do projeto Coolify não configurado',
        fix_hint: 'adicione infra.coolify.projectName no manage.config.json',
      };
    }

    log.info(`Fonte: ${source}`);
    log.info(`Targets: ${[...targets].join(', ')}`);
    log.info(`Modo: ${apply ? 'apply' : 'plano (dry-run)'}`);
    log.info(`Environments: ${envsToProcess.join(', ')}`);

    let perEnvSecrets = {};
    let coolifyResources = {};
    let baseUrl = '';
    let token = '';

    if (source === 'env') {
      const env = validateLocalEnv();
      if (!env.ok) {
        return {
          ok: false,
          message: 'Variáveis de ambiente obrigatórias ausentes',
          fix_hint: 'preencha COOLIFY_BASE_URL, COOLIFY_API_TOKEN, CLOUDFLARE_API_TOKEN e CLOUDFLARE_ACCOUNT_ID no .env',
          details: env.errors,
        };
      }
      baseUrl = env.baseUrl;
      token = env.token;

      const resolved = await resolveSecretsFromEnv(cfg, env);
      if (!resolved.ok) {
        return { ok: false, message: 'Falha ao resolver secrets do Coolify', details: resolved.problems || [resolved.error] };
      }

      for (const envName of WRANGLER_ENVS) {
        perEnvSecrets[envName] = {
          CLOUDFLARE_API_TOKEN: env.cfToken,
          CLOUDFLARE_ACCOUNT_ID: env.cfAccount,
          COOLIFY_API_TOKEN: env.token,
          COOLIFY_BASE_URL: env.baseUrl,
          PB_URL: resolved.secrets[`PB_URL_${envName}`],
          DATABASE_URL: resolved.secrets[`DATABASE_URL_${envName}`],
        };
      }
      coolifyResources = resolved.allResources;
    } else {
      const resolved = resolveSecretsFromGithub(cfg);
      if (!resolved.ok) {
        return { ok: false, message: 'Secrets do GitHub ausentes', details: resolved.errors };
      }
      perEnvSecrets = resolved.perEnv;
      baseUrl = perEnvSecrets[WRANGLER_ENVS[0]]?.COOLIFY_BASE_URL || '';
      token = perEnvSecrets[WRANGLER_ENVS[0]]?.COOLIFY_API_TOKEN || '';

      // No modo github, ainda precisamos listar resources do Coolify por environment.
      if (targets.has('coolify')) {
        const projectResult = await getProjectByName(cfg.projectName, token, baseUrl);
        if (!projectResult.ok) {
          return { ok: false, message: `Falha ao localizar projeto no Coolify: ${projectResult.error}` };
        }
        const projectUuid = projectResult.project.uuid;
        for (const envName of WRANGLER_ENVS) {
          const coolifyEnvName = cfg.coolify.environments[envName] || envName;
          const r = await listProjectResources(projectUuid, coolifyEnvName, token, baseUrl);
          if (r.ok) coolifyResources[envName] = r.resources;
        }
      }
    }

    // Remove valores undefined de cada ambiente.
    for (const envName of Object.keys(perEnvSecrets)) {
      perEnvSecrets[envName] = Object.fromEntries(
        Object.entries(perEnvSecrets[envName]).filter(([, v]) => v !== undefined)
      );
    }

    const wrangler = targets.has('wrangler') ? findWranglerBinary(paths.root) : null;
    if (targets.has('wrangler') && !wrangler) {
      log.warn('wrangler não encontrado no PATH — comandos serão gerados, mas não executáveis localmente');
    }

    const plan = [];
    const details = [];
    const problems = [];

    for (const envName of envsToProcess) {
      const secrets = perEnvSecrets[envName];
      const githubEnvName = cfg.github.environments[envName] || envName;
      const coolifyEnvName = cfg.coolify.environments[envName] || envName;

      log.info(`\n→ Environment Wrangler: ${envName} | GitHub: ${githubEnvName} | Coolify: ${coolifyEnvName}`);

      // Wrangler
      if (targets.has('wrangler')) {
        for (const key of Object.keys(secrets)) {
          plan.push({ platform: 'wrangler', envName, key, cmd: wranglerCommand(wrangler, envName, key) });
          if (apply && wrangler) {
            try {
              applyWranglerSecret(wrangler, envName, key, secrets[key], paths.root);
              details.push(`[wrangler:${envName}] ${key} aplicado`);
            } catch (e) {
              problems.push(`[wrangler:${envName}] ${key}: ${e.message}`);
            }
          }
        }
      }

      // GitHub
      if (targets.has('github') && source !== 'github') {
        const ensure = ensureGitHubEnvironment(githubEnvName, cfg.repo);
        if (!ensure.ok) {
          problems.push(`[github:${githubEnvName}] não foi possível garantir environment: ${ensure.error}`);
          continue;
        }
        if (ensure.created) details.push(`[github:${githubEnvName}] environment criado`);

        for (const key of Object.keys(secrets)) {
          plan.push({ platform: 'github', envName: githubEnvName, key, cmd: githubSecretCommand(key, githubEnvName) });
          if (apply) {
            try {
              setGitHubSecret(key, secrets[key], githubEnvName, { cwd: paths.root });
              details.push(`[github:${githubEnvName}] ${key} aplicado`);
            } catch (e) {
              problems.push(`[github:${githubEnvName}] ${key}: ${e.message}`);
            }
          }
        }
      }

      // Coolify
      if (targets.has('coolify')) {
        const resources = coolifyResources[envName] || [];
        if (resources.length === 0) {
          problems.push(`[coolify:${coolifyEnvName}] nenhum resource encontrado`);
          continue;
        }
        for (const resource of resources) {
          plan.push({
            platform: 'coolify',
            envName: coolifyEnvName,
            resource: resource.name || resource.uuid,
            key: `${Object.keys(secrets).length} vars`,
            cmd: `PATCH /api/v1/${resource.kind}s/${resource.uuid}/envs/bulk`,
          });
          if (apply) {
            try {
              const r = await bulkUpdateEnvVars(resource.uuid, resource.kind, secrets, token, baseUrl);
              if (r.ok) {
                details.push(`[coolify:${coolifyEnvName}] ${resource.name || resource.uuid}: envs aplicadas`);
              } else {
                problems.push(`[coolify:${coolifyEnvName}] ${resource.name || resource.uuid}: ${r.error}`);
              }
            } catch (e) {
              problems.push(`[coolify:${coolifyEnvName}] ${resource.name || resource.uuid}: ${e.message}`);
            }
          }
        }
      }
    }

    // Imprime plano
    console.log('');
    console.log('═══════════════════════════════════════════════════════════════');
    console.log('  PLANO DE SINCRONIZAÇÃO DE SECRETS');
    console.log('═══════════════════════════════════════════════════════════════');
    for (const item of plan) {
      if (item.platform === 'wrangler') {
        console.log(`\n[wrangler:${item.envName}] ${item.key}`);
        console.log(`echo '<${item.key}>' | ${item.cmd}`);
      } else if (item.platform === 'github') {
        console.log(`\n[github:${item.envName}] ${item.key}`);
        console.log(item.cmd);
      } else if (item.platform === 'coolify') {
        console.log(`\n[coolify:${item.envName}] ${item.resource} → ${item.cmd} (${item.key})`);
      }
    }
    console.log('');

    if (problems.length > 0) {
      return {
        ok: false,
        message: `${problems.length} problema(s) ao sincronizar secrets`,
        fix_hint: 'verifique tokens, permissões e nomes dos environments/resources',
        details: [...details, '', 'Problemas:', ...problems],
      };
    }

    return {
      ok: true,
      dry_run: !apply,
      message: apply
        ? 'Secrets sincronizados'
        : 'Plano gerado (rode com --apply para aplicar)',
      details,
    };
  },
};
