/**
 * release/lib/contracts/ReleaseTarget.mjs — Porta (port) do adaptador de release
 *
 * Define o contrato que todo adaptador de target deve implementar.
 * Adaptadores concretos vivem em release/lib/targets/.
 *
 * Nenhuma classe — apenas JSDoc typedef + função de validação loud-fail.
 */

/**
 * @typedef {Object} ReleaseTarget
 *
 * @property {string} slug
 *   Identificador curto do target (ex.: 'npm', 'wrangler').
 *
 * @property {string} name
 *   Nome legível (ex.: 'npm package').
 *
 * @property {(dir: string) => boolean} detect
 *   Detecta automaticamente se o diretório `dir` é deste tipo de target.
 *   Deve ser rápido e sem I/O pesada (somente existsSync em package.json etc.).
 *
 * @property {(dir: string) => string[]} validateManifest
 *   Valida o manifesto (package.json, wrangler.toml etc.) em `dir`.
 *   Retorna TODOS os problemas de uma vez (array vazio = ok).
 *   NÃO para no primeiro erro.
 *
 * @property {(dir: string) => string} readVersion
 *   Lê a versão atual do manifesto em `dir`.
 *
 * @property {(dir: string, version: string) => void} writeVersion
 *   Escreve a nova versão no manifesto em `dir`, preservando formatação.
 *
 * @property {(dir: string, log: object) => void} build
 *   Executa o build do pacote em `dir` (se aplicável).
 *   `log` é o objeto de log do ctx: { info, warn, error, success }.
 *
 * @property {(dir: string, opts: {
 *   version: string,
 *   channel: 'latest'|'next',
 *   npmToken: string,
 *   dryRun: boolean,
 *   log: object,
 * }) => { published: boolean, registryUrl?: string }} publish
 *   Publica o pacote no registry.
 *   Retorna `{ published: true, registryUrl }` em sucesso ou `{ published: false }` em dry-run.
 */

// ─── assertTarget ──────────────────────────────────────────────────────────────

/**
 * Valida que `obj` implementa todos os métodos do contrato ReleaseTarget.
 * Fail-loud: lança erro descritivo se algum método estiver faltando.
 *
 * @param {unknown} obj — candidato a ReleaseTarget
 * @returns {ReleaseTarget} — o mesmo objeto (para uso inline)
 * @throws {Error} se qualquer método obrigatório estiver ausente
 */
export function assertTarget(obj) {
  if (!obj || typeof obj !== 'object') {
    throw new Error('assertTarget: objeto inválido (null ou não-objeto)');
  }

  const requiredMethods = [
    'detect',
    'validateManifest',
    'readVersion',
    'writeVersion',
    'build',
    'publish',
  ];

  const requiredProps = ['slug', 'name'];

  const missing = [];

  for (const prop of requiredProps) {
    if (typeof obj[prop] !== 'string' || !obj[prop]) {
      missing.push(`propriedade string '${prop}'`);
    }
  }

  for (const method of requiredMethods) {
    if (typeof obj[method] !== 'function') {
      missing.push(`método '${method}'`);
    }
  }

  if (missing.length > 0) {
    throw new Error(
      `ReleaseTarget '${obj?.slug ?? '?'}' incompleto — faltam: ${missing.join(', ')}\n` +
      'Implemente todos os métodos do contrato antes de registrar o adaptador.'
    );
  }

  return obj;
}
