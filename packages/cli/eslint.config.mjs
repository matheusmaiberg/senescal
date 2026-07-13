import js from '@eslint/js';
import globals from 'globals';

/**
 * Flat config do CLI (eslint 10). O código é ESM puro (`.mjs`), Node >= 20,
 * sem transpiler. Base = recomendado do @eslint/js; ajustes abaixo refletem
 * a adoção do eslint num código que nunca foi lintado (ver decisions da chore).
 */
export default [
  {
    ignores: [
      '**/node_modules/**',
      '**/dist/**',
      '**/coverage/**',
      'pnpm-lock.yaml',
      // Templates são copiados para OUTROS repos e executados em runtimes
      // próprios: hooks recebem stdin; workflows têm globais (agent/phase/...)
      // e usam top-level return. Lintá-los aqui como ESM standalone gera falsos
      // positivos (parse error, no-undef). Fora do escopo do lint do CLI.
      'templates/**',
      // Scaffolds de plugin (prefixo _): destructuram { paths, config, args }
      // de propósito, como documentação do contexto disponível para quem copia
      // o template — corpo é placeholder. Não são código ativo (discovery pula
      // o prefixo _). Lintar unused-vars aqui é falso positivo.
      'src/_templates/**',
    ],
  },
  js.configs.recommended,
  {
    languageOptions: {
      ecmaVersion: 'latest',
      sourceType: 'module',
      globals: {
        ...globals.node,
      },
    },
    rules: {
      // Duas regras novas e opinativas do eslint 10 são ESTILO (não bug) e
      // exigiriam retrofit amplo num código legado — desligadas na adoção,
      // com porta aberta para reabrir como melhoria dedicada:
      //  - preserve-caught-error: exige `{ cause }` em todo rethrow.
      //  - no-useless-assignment: sinaliza atribuições defensivas/legibilidade.
      'preserve-caught-error': 'off',
      'no-useless-assignment': 'off',
      // Não sinaliza binding de catch não usado (o padrão `catch {}` já é
      // idiomático no código) nem identificadores prefixados com `_`
      // (convenção de "intencionalmente ignorado").
      'no-unused-vars': [
        'error',
        {
          caughtErrors: 'none',
          argsIgnorePattern: '^_',
          varsIgnorePattern: '^_',
          // Padrão idiomático de "omitir chave": `({ body, ...rest }) => rest`.
          ignoreRestSiblings: true,
        },
      ],
    },
  },
];
