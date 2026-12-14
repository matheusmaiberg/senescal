/**
 * lib/errors.mjs — Contrato de erro de configuração ausente.
 *
 * ConfigError é o contrato de config/env ausente ou vazia — e SOMENTE isso.
 * Discriminador: `err instanceof ConfigError`. `fixHint` = string acionável
 * (o que definir/rodar). Erro de rede/transporte NÃO é ConfigError (irmão
 * separado, TG futura do facade de rede).
 */
export class ConfigError extends Error {
  /**
   * @param {string} message
   * @param {{ fixHint?: string }} [opts]
   */
  constructor(message, { fixHint } = {}) {
    super(message);
    this.name = 'ConfigError';
    this.fixHint = fixHint ?? '';
  }
}

/**
 * Exige uma env var não-vazia. Pura: sem side effects (default lê process.env).
 * @param {string} name
 * @param {string|null} [value] — opcional; omitido/`undefined` lê `process.env[name]`
 *   (default parameter). `null` e `''` contam como ausente e lançam — `''` injetado
 *   NÃO cai para o ambiente, só `undefined` dispara o default.
 * @returns {string} o valor
 * @throws {ConfigError} quando ausente ou vazia (`undefined` de env, `null` ou `''` contam como ausente)
 */
export function requireEnv(name, value = process.env[name]) {
  if (value === undefined || value === null || value === '') {
    throw new ConfigError(`Variável de ambiente obrigatória ausente: ${name}`, {
      fixHint: `defina ${name} no ambiente`,
    });
  }
  return value;
}

/**
 * Exige um campo de config (dot-path) presente num objeto já carregado.
 * Pura: sem I/O (não lê disco).
 * @param {string} path — dot-path, ex.: 'repo.owner'
 * @param {object} obj
 * @returns {*} o valor resolvido
 * @throws {ConfigError} quando o caminho não resolve ou resolve para undefined/null/''
 */
export function requireConfig(path, obj) {
  let current = obj;
  for (const segment of path.split('.')) {
    if (
      current === null || typeof current !== 'object'
      || !Object.prototype.hasOwnProperty.call(current, segment)
    ) {
      throw new ConfigError(`Configuração obrigatória ausente: ${path}`, {
        fixHint: `defina ${path} na configuração do projeto`,
      });
    }
    current = current[segment];
  }
  if (current === undefined || current === null || current === '') {
    throw new ConfigError(`Configuração obrigatória ausente: ${path}`, {
      fixHint: `defina ${path} na configuração do projeto`,
    });
  }
  return current;
}
