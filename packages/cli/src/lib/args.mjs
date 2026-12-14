/**
 * lib/args.mjs — Parser deterministico de argv para o senescal.
 *
 * Regras:
 *   - `--` termina o parsing de flags; tudo depois vai para positional.
 *   - `--flag=value` e `--flag value` sao equivalentes.
 *   - `--flag=true|false` sao normalizados para booleano.
 *   - Flags single-dash de um caractere (`-f`) viram `flags.f = true`.
 *   - Qualquer token que comeca com `-` seguido de digito (ex: `-1`) e tratado como positional.
 *   - `--dry-run` e mapeado para `flags['dry-run'] = true` e `dryRun = true`.
 *   - Flags em BOOLEAN_FLAGS (ex.: --admin, --closes, --no-close, --json, --force)
 *     NUNCA consomem o proximo token: `--admin 203` -> { admin:true, positional:['203'] }.
 *     Para forcar valor numa flag booleana, use a forma `--flag=valor`.
 */

// Flags SEMPRE booleanas: nunca consomem o próximo token (viram `true`).
// Fonte ÚNICA — nova flag sempre-booleana = uma linha aqui.
// Para forçar um valor numa flag do set, use a forma `--flag=valor` (ex.: `--admin=false`).
// NÃO incluir:
//   • flags de aridade variável — `create` é boolean em make/milestone-from-spec
//     mas recebe título em sync/subtasks (`flags.create ?? flags.c`);
//   • aliases single-dash (`-v`, `-f`, `-a`) — o ramo de 1 caractere já não consome.
const BOOLEAN_FLAGS = new Set([
  'admin',
  'agent-format',
  'all',
  'append',
  'apply',
  'check',
  'closes',
  'dry-run',
  'for-agent',
  'force',
  'here',
  'json',
  'list',
  'local',
  'no-activate',
  'no-cleanup',
  'no-close',
  'no-env',
  'no-node-modules',
  'no-sync',
  'overwrite',
  'preserve-existing',
  'skip-protection',
  'verbose',
  'vscode',
]);

/**
 * @param {string[]} argv
 * @param {{ allowDuplicates?: boolean }} [opts]
 * @returns {{ positional: string[], flags: Record<string, string|boolean|number|Array<string|boolean|number>>, dryRun: boolean }}
 */
export function parseArgs(argv, { allowDuplicates = false } = {}) {
  const positional = [];
  const flags = {};

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];

    if (arg === '--') {
      positional.push(...argv.slice(i + 1));
      break;
    }

    if (arg === '--help' || arg === '-h') {
      setFlag(flags, 'help', true, allowDuplicates);
      continue;
    }

    if (arg.startsWith('--')) {
      const eq = arg.indexOf('=');
      if (eq !== -1) {
        const key = arg.slice(2, eq);
        setFlag(flags, key, normalizeValue(arg.slice(eq + 1)), allowDuplicates);
      } else {
        const key = arg.slice(2);
        if (BOOLEAN_FLAGS.has(key)) {
          // Flag sempre-booleana: NÃO engole o posicional seguinte.
          setFlag(flags, key, true, allowDuplicates);
        } else if (i + 1 < argv.length && !isFlag(argv[i + 1]) && argv[i + 1] !== '--') {
          setFlag(flags, key, normalizeValue(argv[++i]), allowDuplicates);
        } else {
          setFlag(flags, key, true, allowDuplicates);
        }
      }
      continue;
    }

    if (arg.startsWith('-') && arg.length === 2 && !/^-\d$/.test(arg)) {
      setFlag(flags, arg.slice(1), true, allowDuplicates);
      continue;
    }

    positional.push(arg);
  }

  return {
    positional,
    flags,
    dryRun: flags['dry-run'] === true || flags['dryRun'] === true,
  };
}

/**
 * Parser de flags globais conhecidas. Retorna o restante dos args para o plugin.
 *
 * @param {string[]} argv
 * @returns {{ dryRun: boolean, json: boolean, help: boolean, rest: string[] }}
 */
export function parseGlobalArgs(argv) {
  const parsed = parseArgs(argv);
  return {
    dryRun: parsed.dryRun,
    json: parsed.flags.json === true,
    help: parsed.flags.help === true,
    rest: parsed.positional,
  };
}

function setFlag(flags, key, value, allowDuplicates) {
  if (key in flags) {
    if (!allowDuplicates) {
      throw new Error(`Flag "--${key}" duplicada`);
    }
    const current = flags[key];
    if (Array.isArray(current)) {
      current.push(value);
    } else {
      flags[key] = [current, value];
    }
    return;
  }

  flags[key] = value;
}

function isFlag(token) {
  if (!token) return false;
  if (token === '--') return false;
  if (/^-\d$/.test(token)) return false;
  return token.startsWith('-');
}

function normalizeValue(value) {
  if (value === 'true') return true;
  if (value === 'false') return false;
  if (/^-?\d+$/.test(value)) return Number(value);
  return value;
}
