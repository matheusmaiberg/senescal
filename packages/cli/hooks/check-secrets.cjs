#!/usr/bin/env node
/**
 * check-secrets.cjs
 * Pre-commit hook: protege contra vazamento acidental de secrets.
 *
 * Regras:
 *   1. Arquivos .env reais nunca podem ser commitados.
 *   2. Arquivos staged nao podem conter valores que parecem tokens/keys reais.
 *   3. .env.example deve existir e listar todas as variaveis obrigatorias.
 *
 * Nunca exibe o valor detectado — apenas arquivo, linha e tipo de secret.
 */

const { execSync } = require('child_process');
const fs = require('fs');
const path = require('path');
const { defaultLogger: log } = require('./lib/logger.cjs');

const { resolveProjectRoot, resolvePaths, loadConfigTolerant } = require('./lib/root.cjs');
const ROOT = resolveProjectRoot();
const P = resolvePaths(ROOT, loadConfigTolerant(ROOT));

const REPO_ROOT = P.root;

// Variaveis que devem constar em .env.example (podem ser estendidas via manage.config.json secrets.expectedEnvs)
const DEFAULT_EXPECTED_ENVS = [
  'CLOUDFLARE_API_TOKEN',
  'CLOUDFLARE_ACCOUNT_ID',
  'COOLIFY_API_TOKEN',
  'COOLIFY_BASE_URL',
  'PB_URL',
  'DATABASE_URL',
];

const CONFIG = loadConfigTolerant(ROOT) || {};
const EXPECTED_ENVS = Array.isArray(CONFIG.secrets?.expectedEnvs)
  ? CONFIG.secrets.expectedEnvs
  : DEFAULT_EXPECTED_ENVS;

// Arquivos .env permitidos (templates/exemplos). Qualquer outro .env* e bloqueado.
const ALLOWED_ENV_FILES = new Set([
  '.env.example',
  '.env.sample',
  '.env.template',
  '.env.schema',
]);

// Extensoes e paths que nao fazem sentido escanear por texto de secrets.
const SKIP_EXTENSIONS = new Set([
  '.png', '.jpg', '.jpeg', '.gif', '.webp', '.ico', '.svg',
  '.mp4', '.webm', '.mov', '.mp3', '.wav', '.ogg',
  '.zip', '.tar', '.gz', '.rar', '.7z',
  '.pdf', '.doc', '.docx', '.xls', '.xlsx',
  '.ttf', '.otf', '.woff', '.woff2', '.eot',
  '.lock', '.lockb',
]);

const SKIP_PATH_PATTERNS = [
  /node_modules\//,
  /\.git\//,
  /dist\//,
  /build\//,
  /coverage\//,
  /\.next\//,
];

function getStagedFiles() {
  try {
    return execSync('git diff --cached --name-only --diff-filter=ACMR', {
      encoding: 'utf-8',
      cwd: REPO_ROOT,
    })
      .trim()
      .split('\n')
      .filter(Boolean);
  } catch {
    return [];
  }
}

function isSkippableFile(file) {
  const lower = file.toLowerCase();
  if (SKIP_PATH_PATTERNS.some(p => p.test(lower))) return true;
  const ext = path.extname(lower);
  return SKIP_EXTENSIONS.has(ext);
}

function blockDotEnvFiles(staged) {
  const errors = [];
  for (const file of staged) {
    const basename = path.basename(file);
    if (!basename.startsWith('.env')) continue;
    if (ALLOWED_ENV_FILES.has(basename)) continue;
    errors.push(`${file} — arquivos .env reais nao podem ser commitados`);
  }
  return errors;
}

// Padrões que indicam valores reais (nao placeholders).
// Cada matcher deve ter `name` e `test` (funcao que recebe a linha e retorna true).
const SECRET_PATTERNS = [
  {
    name: 'Cloudflare API token',
    test(line) {
      return /CLOUDFLARE_API_TOKEN\s*=\s*[a-f0-9]{37}/i.test(line);
    },
  },
  {
    name: 'Coolify API token',
    test(line) {
      return /COOLIFY_API_TOKEN\s*=\s*\d+\|[A-Za-z0-9]{24,}/.test(line);
    },
  },
  {
    name: 'Stripe secret/live key',
    test(line) {
      return /sk_(live|test|prod)_\w{24,}/.test(line);
    },
  },
  {
    name: 'Clerk secret key',
    test(line) {
      return /sk_(test|live)_[A-Za-z0-9]{24,}/.test(line);
    },
  },
  {
    name: 'AWS access key',
    test(line) {
      return /AKIA[0-9A-Z]{16}/.test(line);
    },
  },
  {
    name: 'private key block',
    test(line) {
      return /-----BEGIN\s+(RSA\s+|OPENSSH\s+|EC\s+|DSA\s+)?PRIVATE\s+KEY-----/.test(line);
    },
  },
  {
    name: 'URL com credencial real',
    test(line) {
      // Captura DATABASE_URL/REDIS_URL/etc com senha que nao e placeholder comum.
      const m = line.match(/([A-Z_]*(?:DATABASE|POSTGRES|REDIS|MONGO|AMQP|MQTT)_URL\s*=\s*["']?)([^\s"']+)/i);
      if (!m) return false;
      const url = m[2];
      try {
        const parsed = new URL(url);
        // Host local nunca e secret de producao vazado: docker-compose/dev
        // usam user:pass dummy (ex.: pernoyt:pernoyt@localhost). Nao flagar —
        // caso contrario o hook bloqueia .env.example legitimo e vira
        // --no-verify habitual (guardrail que grita lobo e desligada).
        const localHosts = ['localhost', '127.0.0.1', '0.0.0.0', '::1', 'host.docker.internal'];
        if (localHosts.includes(parsed.hostname)) return false;
        const pass = parsed.password;
        if (!pass || pass.length < 2) return false;
        const lower = pass.toLowerCase();
        const placeholders = ['password', 'pass', 'senha', 'placeholder', 'secret', 'changeme', 'sua_senha', 'yourpassword', 'example'];
        return !placeholders.some(p => lower.includes(p));
      } catch {
        return false;
      }
    },
  },
  {
    name: 'token/secret/key de alta entropia',
    test(line) {
      // Linhas do tipo FOO_TOKEN=, FOO_SECRET=, FOO_KEY= com valor longo e complexo.
      const m = line.match(/[A-Z_]*(TOKEN|SECRET|KEY)\s*=\s*["']?([A-Za-z0-9_\-/.+]{32,})["']?/);
      if (!m) return false;
      const value = m[2];
      const lower = value.toLowerCase();
      const placeholders = ['your', 'placeholder', 'changeme', 'example', 'sample', 'test', 'dummy', 'xxxxxxxx', 'aaaaaa', '000000'];
      if (placeholders.some(p => lower.includes(p))) return false;
      // Evita falsos positivos com paths, hashes de lockfile, etc.
      if (value.includes('/') || value.includes('\\')) return false;
      return true;
    },
  },
];

function scanStagedForSecrets(staged) {
  const errors = [];
  for (const file of staged) {
    if (isSkippableFile(file)) continue;
    const abs = path.join(REPO_ROOT, file);
    if (!fs.existsSync(abs) || fs.statSync(abs).isDirectory()) continue;
    let content;
    try {
      content = fs.readFileSync(abs, 'utf8');
    } catch {
      continue;
    }
    const lines = content.split('\n');
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      for (const pattern of SECRET_PATTERNS) {
        if (pattern.test(line)) {
          errors.push(`${file}:${i + 1} — possivel ${pattern.name} detectado`);
          break; // so reporta o primeiro match por linha
        }
      }
    }
  }
  return errors;
}

function checkEnvExample() {
  const errors = [];
  const examplePath = path.join(REPO_ROOT, '.env.example');
  if (!fs.existsSync(examplePath)) {
    errors.push('.env.example nao encontrado na raiz do projeto');
    return errors;
  }
  const content = fs.readFileSync(examplePath, 'utf8');
  const keys = new Set(
    content
      .split('\n')
      .map(line => line.trim())
      .filter(line => line && !line.startsWith('#') && line.includes('='))
      .map(line => line.split('=')[0].trim())
  );
  for (const expected of EXPECTED_ENVS) {
    if (!keys.has(expected)) {
      errors.push(`.env.example esta faltando a variavel obrigatoria: ${expected}`);
    }
  }
  return errors;
}

function main() {
  log.info('🔒 Verificando secrets no commit...');

  const staged = getStagedFiles();
  const errors = [];

  errors.push(...blockDotEnvFiles(staged));
  errors.push(...scanStagedForSecrets(staged));

  // .env.example so precisa estar correto se ele proprio foi alterado ou se e novo commit.
  const envExampleModified = staged.some(f => path.basename(f) === '.env.example');
  if (envExampleModified || !fs.existsSync(path.join(REPO_ROOT, '.env.example'))) {
    errors.push(...checkEnvExample());
  }

  if (errors.length > 0) {
    log.error('');
    log.error('═══════════════════════════════════════════════════════════════');
    log.error('  COMMIT BLOQUEADO — Possivel vazamento de secrets detectado');
    log.error('═══════════════════════════════════════════════════════════════');
    log.error('');
    for (const e of errors) {
      log.error(`  • ${e}`);
    }
    log.error('');
    log.error('Corrija antes de commitar. Em emergencia: git commit --no-verify');
    log.error('');
    process.exit(1);
  }

  log.success('✅ Nenhum secret detectado nos arquivos staged');
}

main();
