# Sistema de release

> **Pergunta canônica:** "Como o pipeline de release funciona (contracts,
> targets, registry)?"
>
> O domínio de release vive em `src/release/` e segue a mesma filosofia do
> resto do prismanage: **funcional, sem classes, port & adapter**. O pipeline
> não sabe se está publicando no npm, no wrangler ou em qualquer outro lugar —
> ele só sabe que cada target implementa um contrato (`ReleaseTarget`), e
> delega. Adicionar um target novo é implementar o contrato e registrar — zero
> mudança no pipeline.
>
> **Replicação:** seções `[MOLDE]` são reutilizáveis por qualquer CLI que
> adota port-adapter funcional para targets de release. Seções `[ESPECÍFICO]`
> descrevem o prismanage.ai.
>
> **Relação com outros docs:** os princípios de arquitetura estão em
> [`principios/funcional-sem-classes.md`](../principios/funcional-sem-classes.md)
> e
> [`principios/port-adapter-functional.md`](../principios/port-adapter-functional.md).
> O roteiro de desacoplamento em
> [`desacoplamento-pragmatico.md`](../../../packages/cli/docs/desacoplamento-pragmatico.md).

---

## 1. O que é `[MOLDE]`

O sistema de release é um **pipeline target-agnostic** que orquestra:
prontidão → testes → versão → changelog → commit/tag → publish → push →
GitHub Release. A parte específica de cada registry (npm, wrangler, etc.)
fica isolada em **adapters** que implementam um contrato (`ReleaseTarget`).

O pipeline nunca importa `npm` nem conhece detalhes de nenhum registry. Ele
chama `target.build(dir, log)` e `target.publish(dir, opts)` — o adapter
concreto sabe o que fazer. Essa separação permite adicionar targets sem
tocar no fluxo, e testar o pipeline sem mock de I/O externa.

---

## 2. Contrato `ReleaseTarget` `[MOLDE]`

O contrato é um **typedef JSDoc + função `assertTarget`** — nenhuma classe,
nenhuma interface TypeScript. Fonte canônica:
[`release/lib/contracts/ReleaseTarget.mjs`](../../../packages/cli/src/release/lib/contracts/ReleaseTarget.mjs).

### Typedef

```javascript
/**
 * @typedef {Object} ReleaseTarget
 *
 * @property {string} slug          — identificador curto ('npm', 'wrangler')
 * @property {string} name          — nome legível ('npm package')
 * @property {(dir: string) => boolean} detect
 * @property {(dir: string) => string[]} validateManifest
 * @property {(dir: string) => string} readVersion
 * @property {(dir: string, version: string) => void} writeVersion
 * @property {(dir: string, log: object) => void} build
 * @property {(dir: string, opts: {
 *   version: string,
 *   channel: 'latest'|'next',
 *   npmToken: string,
 *   dryRun: boolean,
 *   log: object,
 * }) => { published: boolean, registryUrl?: string }} publish
 */
```

Cada método tem responsabilidade única:

| Método | O que faz | Contrato |
|---|---|---|
| `detect(dir)` | Detecta se `dir` é deste target | Rápido, sem I/O pesada (só `existsSync` etc.) |
| `validateManifest(dir)` | Valida o manifesto (package.json, wrangler.toml…) | Retorna **todos** os problemas de uma vez (array vazio = ok) |
| `readVersion(dir)` | Lê a versão atual | String semver |
| `writeVersion(dir, version)` | Escreve nova versão | Preserva formatação do manifesto |
| `build(dir, log)` | Executa o build | `log` = `{ info, warn, error, success }` |
| `publish(dir, opts)` | Publica no registry | Retorna `{ published, registryUrl? }` |

### `assertTarget` — fail-loud na carga

A função de validação é chamada **no registro** (load-time do `registry.mjs`),
não em runtime. Se um adapter estiver incompleto, o erro aparece antes de
qualquer comando rodar:

```javascript
export function assertTarget(obj) {
  const requiredMethods = [
    'detect', 'validateManifest', 'readVersion',
    'writeVersion', 'build', 'publish',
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
```

Esse padrão (typedef + assert) é o molde canônico de **port** do prismanage —
detalhes em
[`principios/funcional-sem-classes.md`](../principios/funcional-sem-classes.md).

---

## 3. Adapter npm `[ESPECÍFICO — prismanage]`

O adapter npm vive em
[`release/lib/targets/npm.mjs`](../../../packages/cli/src/release/lib/targets/npm.mjs)
e é um **objeto literal** (não classe) que implementa todos os métodos do
contrato `ReleaseTarget`.

### Export

```javascript
export const npmTarget = {
  slug: 'npm',
  name: 'npm package',
  detect,
  validateManifest,
  readVersion,
  writeVersion,
  build,
  publish,
};
```

### `detect` — heurística sem I/O pesada

```javascript
function detect(dir) {
  const pkgPath = join(dir, 'package.json');
  if (!existsSync(pkgPath)) return false;

  let pkg;
  try { pkg = JSON.parse(readFileSync(pkgPath, 'utf-8')); }
  catch { return false; }

  const hasEntry = !!(pkg.bin || pkg.main || pkg.exports);
  if (!hasEntry) return false;

  // Exclui projetos Next.js e Vite (não são pacotes npm puros)
  const allDeps = {
    ...pkg.dependencies, ...pkg.devDependencies, ...pkg.peerDependencies,
  };
  return !('next' in allDeps) && !('vite' in allDeps);
}
```

A regra: tem `package.json` com ponto de entrada (`bin`/`main`/`exports`) e
**não** é projeto Next.js nem Vite.

### `validateManifest` — agrega todos os problemas

O adapter valida **todos** os campos de uma vez (não para no primeiro):
`name`, `version` (semver), `description`, `license`, `repository.url`,
ponto de entrada, `engines.node`, `files` e `private !== true`. Retorna
array de strings — vazio = ok.

### `publish` — userconfig temporário

O publish cria um `.npmrc` temporário em `os.tmpdir()` com o token de auth,
usa `--userconfig` para não tocar no `~/.npmrc` do usuário, e remove o
arquivo no `finally` (mesmo em erro). O `npm` é invocado via
[`release/lib/npm-exec.mjs`](../../../packages/cli/src/release/lib/npm-exec.mjs)
— que resolve a compatibilidade Windows + Node 20.12 (CVE-2024-27980)
invocando `npm-cli.js` com o próprio `node`, sem shell.

---

## 4. Registry `[MOLDE]`

O registry
([`release/lib/registry.mjs`](../../../packages/cli/src/release/lib/registry.mjs))
é um `Map` que valida todos os adapters na **carga do módulo** (fail-loud
imediato). Duas funções públicas:

```javascript
import { assertTarget } from './contracts/ReleaseTarget.mjs';
import { npmTarget } from './targets/npm.mjs';

const TARGETS = new Map([
  ['npm', assertTarget(npmTarget)],
]);
```

### `getTarget(slug)`

Retorna o adapter pelo slug. Erro descritivo se não existir:

```javascript
export function getTarget(slug) {
  const target = TARGETS.get(slug);
  if (!target) {
    const implemented = [...TARGETS.keys()].join(', ');
    throw new Error(
      `target '${slug}' não implementado — implementados: ${implemented}`
    );
  }
  return target;
}
```

### `detectTarget(dir)`

Itera sobre os adapters e retorna o primeiro cujo `detect(dir)` retorna
`true`. Lança erro se nenhum for detectado — o caller pode forçar com
`--target <slug>`.

O registry é o **ponto central de expansão**: adicionar um target novo é
só incluir uma linha no `Map` (e o adapter implementar o contrato completo).

---

## 5. Pipeline `[MOLDE]`

O pipeline
([`release/lib/pipeline.mjs`](../../../packages/cli/src/release/lib/pipeline.mjs))
orquestra os 10 passos do fluxo de release. É consumido por dois plugins de
ação: `release/run/pre.mjs` (canal `pre`) e `release/run/publish.mjs` (canal
`stable`).

### Fluxo

```
1. resolve target (detect ou --target <slug>)
2. valida prontidão (validateReadiness)
3. calcula versão (conventional.mjs)
4. [dry-run → retorna plano]
5. executa testes (npm test)
6. gera changelog (conventional.mjs + gitFacts)
7. escreve versão no manifesto (target.writeVersion)
8. git commit + tag
9. target.build + target.publish
10. git push + gh release create
```

### Pontos-chave

- **Target-agnostic**: o pipeline chama `target.build()` e `target.publish()`
  sem saber se é npm, wrangler ou outro.
- **Dry-run**: retorna o plano (versão, tag, changelog preview) sem executar
  nada a partir do passo 2.
- **Rollback em falha**: se o publish falha, o pipeline retorna instruções
  de rollback local (`git tag -d <tag> && git reset --hard HEAD~1`) — nada
  foi pushado ainda.
- **GitHub Release como cortesia**: se o `gh release create` falha (após
  push e publish), o pipeline retorna `ok: true` com `fix_hint` para criar
  manualmente — o pacote já está publicado.

### Canais

| Canal | Tag npm | Versão | Uso |
|---|---|---|---|
| `stable` | `latest` | `X.Y.Z` | Release de produção |
| `pre` | `next` | `X.Y.Z-rc.N` | Validação antes do stable |

---

## 6. Conventional commits `[MOLDE]`

O módulo
[`release/lib/conventional.mjs`](../../../packages/cli/src/release/lib/conventional.mjs)
é **puro** — sem rede, sem filesystem. Recebe linhas de `git log` e devolve
bump, versão e seção de changelog.

### Parsing

```javascript
export function parseCommitLine(line) {
  const m = /^([0-9a-f]{7,40})\s+(.*)$/.exec(String(line).trim());
  if (!m) return null;
  const [, hash, subject] = m;
  const cc = /^(\w+)(\([^)]*\))?(!)?:\s*(.+)$/.exec(subject);
  if (!cc) return { hash, type: null, scope: null, breaking: false, subject };
  const [, type, scope, bang, description] = cc;
  return {
    hash,
    type: type.toLowerCase(),
    scope: scope ? scope.slice(1, -1) : null,
    breaking: bang === '!',
    subject: description,
  };
}
```

### Regras de bump

| Condição | Bump |
|---|---|
| Algum commit com `!` ou `BREAKING CHANGE` no body | `major` |
| Algum commit `feat` | `minor` |
| Demais (`fix`, `chore`, `docs`…) | `patch` |
| Nenhum commit releasável | `null` (nada a lançar) |

Versões `0.x`: `major` vira `minor` (convenção 0.x instável).

### Pre-release

`nextPrereleaseVersion(current, bump)`: se a versão atual já é `rc.N` da
mesma base, incrementa `N`; senão, gera `<próxima>-rc.0`.

### Renderização de changelog

`renderChangelogSection(version, dateIso, commits)` produz markdown
determinístico com seções ordenadas: `⚠ BREAKING` → `Features` → `Fixes` →
`Performance` → `Refactors` → `Docs` → `Chores` → `Outros`. Commits sem tipo
reconhecível vão em `Outros`.

`prependChangelog(existing, section)` insere a nova seção logo após o header
`# Changelog`, preservando o conteúdo anterior.

---

## 7. Gate de prontidão `[MOLDE]`

Antes de qualquer release, `validateReadiness` (em
[`release/lib/ready.mjs`](../../../packages/cli/src/release/lib/ready.mjs))
agrega **todos** os problemas de uma vez:

| Check | Problema se falhar |
|---|---|
| Árvore git | "árvore git suja" |
| Branch atual | "branch atual ≠ branch padrão" |
| Behind do remote | "branch está N commit(s) atrás" |
| Ahead do remote | "commits não pushados" |
| `gh` autenticado | "gh não autenticado" |
| `NPM_TOKEN` | "npm token inválido" |
| Descrição do repo | "repositório sem descrição no GitHub" |
| Manifesto (adapter) | Problemas retornados por `validateManifest` |
| Commits releasáveis | "nenhum commit desde a última tag" |

O gate é acionado por `prismanage release check ready` e também consumido
internamente pelo pipeline (passo 2).

Comando exposto em
[`release/check/ready.mjs`](../../../packages/cli/src/release/check/ready.mjs).

---

## 8. Como adicionar um target novo `[MOLDE]`

Passo a passo para adicionar um target (ex.: `wrangler`):

### 1. Crie o adapter

```
src/release/lib/targets/wrangler.mjs
```

Implemente **todos** os métodos do contrato `ReleaseTarget`:

```javascript
function detect(dir) {
  // existe wrangler.toml?
}
function validateManifest(dir) {
  // valida campos obrigatórios do wrangler.toml
}
function readVersion(dir) { /* lê versão do wrangler.toml */ }
function writeVersion(dir, version) { /* escreve versão */ }
function build(dir, log) { /* wrangler deploy --dry-run ou equivalente */ }
function publish(dir, { version, channel, npmToken, dryRun, log }) {
  // wrangler deploy / wrangler versions upload
  return { published: true, registryUrl: 'https://...' };
}

export const wranglerTarget = {
  slug: 'wrangler',
  name: 'Cloudflare Worker/Pages',
  detect, validateManifest, readVersion, writeVersion, build, publish,
};
```

### 2. Registre no registry

Em `src/release/lib/registry.mjs`:

```javascript
import { wranglerTarget } from './targets/wrangler.mjs';

const TARGETS = new Map([
  ['npm', assertTarget(npmTarget)],
  ['wrangler', assertTarget(wranglerTarget)],  // ← nova linha
]);
```

O `assertTarget` valida na carga — se faltar algum método, o CLI não inicia.

### 3. Pronto

O pipeline já funciona para o novo target. Zero mudança em `pipeline.mjs`,
zero mudança em `ready.mjs`, zero mudança nos plugins de `run/`.

Comandos disponíveis automaticamente:

```bash
prismanage release check ready --target wrangler
prismanage release run publish --target wrangler
prismanage release run pre --target wrangler
```

---

## 9. Exemplo real: trecho do publish npm `[ESPECÍFICO — prismanage]`

O publish npm ilustra dois padrões importantes: **userconfig temporário**
(não toca no `~/.npmrc` do usuário) e **cleanup no `finally`**:

```javascript
function publish(dir, { version, channel, npmToken, dryRun, log }) {
  const tmpConfig = path.join(os.tmpdir(), `.npmrc-prismanage-${Date.now()}`);

  try {
    writeFileSync(
      tmpConfig,
      `//registry.npmjs.org/:_authToken=${npmToken}\n`,
      { encoding: 'utf-8', mode: 0o600 }
    );

    const publishArgs = [
      'publish', '--access', 'public',
      '--tag', channel,
      '--userconfig', tmpConfig,
    ];
    if (dryRun) publishArgs.push('--dry-run');

    log.info(`Publicando v${version} no canal "${channel}"…`);
    runNpm(publishArgs, { cwd: dir, timeout: 120_000 });

    if (dryRun) return { published: false };

    const pkg = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf-8'));
    return {
      published: true,
      registryUrl: `https://www.npmjs.com/package/${pkg.name}`,
    };
  } finally {
    try { unlinkSync(tmpConfig); } catch { /* ignora */ }
  }
}
```

Dois detalhes dignos de nota:

1. **Token em arquivo temporário, não em env var.** O `npm` aceita
   `--userconfig` apontando para um `.npmrc` alternativo. O arquivo é criado
   com `mode: 0o600` (somente o dono lê) e deletado no `finally`.
2. **`runNpm` é a fonte única** de invocação npm — resolve o bug Windows de
   `.cmd` sem shell (CVE-2024-27980) invocando `npm-cli.js` diretamente com
   o `node`.

---

## 10. Como isso se replica `[MOLDE]`

O padrão target-agnostic com port-adapter funcional se replica em qualquer
domínio que precisa publicar/buildar artefatos em múltiplos registries:

1. **Defina o contrato** como typedef JSDoc + assert (não classe).
2. **Implemente adapters** como objetos literais em `targets/`.
3. **Registre no load-time** — fail-loud na carga, não em runtime.
4. **O pipeline só conhece o contrato** — nunca importa o adapter concreto.
5. **Detect automático** com override manual (`--target`).

O valor: adicionar suporte a um registry novo (wrangler, Docker Hub, GitHub
Packages…) é **um arquivo + uma linha no registry**. O resto do sistema já
funciona.
