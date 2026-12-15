# File-system routing

> **Princípio canônico de descoberta de comandos.** Um comando CLI existe porque
> o arquivo correspondente existe no disco — não porque alguém o registrou numa
> factory, num array central, ou num decorator. Este doc explica o motor
> (`_engine/discover.mjs`) e a convenção que todo novo comando deve respeitar.
>
> **Replicação:** as seções marcadas `[MOLDE]` são reutilizáveis por qualquer
> CLI que adote a convenção domain/action/subcommand — basta trocar os paths
> concretos. As seções `[ESPECÍFICO]` descrevem o senescal.

---

## 1. O que é `[MOLDE]`

Um **mapeamento posicional entre a linha de comando e o filesystem**:

```
senescal <domain> <action> <subcommand>   →   src/<domain>/<action>/<subcommand>.mjs
```

Não há registro manual. Não há array de rotas. Não há factory tree central
onde um mantenedor "cadastra" um novo comando. **O arquivo existir é o
registro.** Apague o arquivo, o comando some. Crie o arquivo, o comando
aparece no `senescal list` na mesma hora.

O motor que varre o disco e resolve cada comando é
[`_engine/discover.mjs`](../../../packages/cli/src/_engine/discover.mjs).

---

## 2. Por que existe `[MOLDE]`

O alternativa ao file-system routing é **registro centralizado**: uma factory
onde cada comando é adicionado à mão (`router.register('foo', fooPlugin)`,
`export const commands = [...]`, um decorator `@command()`, etc.). Esse modelo
três problemas que o file-system routing elimina por construção:

| Problema do registro manual | Como o file-system routing resolve |
|---|---|
| **Esquecimento** — o autor escreve o plugin mas esquece de registrá-lo. O comando não aparece, o revisor só vê no PR. | Impossível esquecer: o arquivo *é* o registro. |
| **Drift** — o registro enumera comandos que já não existem, ou omite comandos novos. O `--help` mente. | A listagem (`senescal list`) lê o disco em tempo real. Zero drift por definição. |
| **Acoplamento** — qualquer mudança de comando exige tocar no arquivo central, gerando conflito em PRs paralelos. | Cada autor toca só no próprio arquivo. O motor de descoberta nunca é editado para adicionar comando. |

O preço pago é **exigir convenção forte** (naming consistente de pastas e
arquivos) — o que, na prática, é exatamente a mesma convenção que um registro
central imporia, só que aplicada em N arquivos pequenos em vez de 1 arquivo
grande.

---

## 3. Como funciona o algoritmo `[MOLDE]`

O motor `discoverAll()` varre `src/` em **três níveis** (domain → action →
subcommand) e produz um array de metadados:

```
src/
  <domain>/           ← varre diretórios; ignora os reservados
    <action>/         ← só aceita se action ∈ VALID_ACTIONS
      <sub>.mjs       ← cada .mjs vira um plugin
```

### 3.1 Regras de aceitação

1. **Domínios reservados** são ignorados: `_engine`, `_templates`, `lib`,
   `core`, `commands`, `utils`, `factories`, `config` (lista canônica em
   [`discover.mjs`](../../../packages/cli/src/_engine/discover.mjs) —
   `IGNORED_DIRS`).
2. **Action tem que ser válida.** A fonte única é
   [`_engine/actions.mjs`](../../../packages/cli/src/_engine/actions.mjs):
   `check`, `make`, `sync`, `run`, `list`, `create`, `guard`, `phase`. Qualquer
   subpasta com outro nome é ignorada.
3. **Nome de arquivo seguro.** `isSafeName()` rejeita `..`, paths absolutos,
   e qualquer caractere fora de `[A-Za-z0-9_.-]` — proteção contra path
   traversal em import dinâmico.
4. **Path ancora em `SRC_DIR`.** `assertSafePath()` valida que o caminho
   resolvido continua dentro de `src/` — segunda barreira de segurança.

### 3.2 Cache por manifesto

Importar 110+ módulos a cada execução é caro. O motor tenta primeiro ler
`.plugin-manifest.json` (gerado por
`packages/cli/scripts/generate-plugin-manifest.mjs`, executado no
`postinstall` — `tools/check/plugins.mjs` apenas valida os contratos dos
plugins, não gera manifesto). O manifesto só
é usado se cada plugin listado tiver `mtime` e `size` iguais ao disco — caso
contrário, descarta e re-varre. `invalidateManifest()` força re-descoberta.

### 3.3 Cache-busting no import dinâmico

Mesmo sem manifesto, cada `import()` leva `?v=<mtimeMs>` na URL — se o autor
editar o plugin e re-executar o CLI na mesma sessão Node, o módulo recarrega
com o conteúdo novo (o Node cacheia por URL).

---

## 4. Como se manifesta no repo `[ESPECÍFICO — senescal]`

### 4.1 Actions canônicas

Definidas em [`_engine/actions.mjs`](../../../packages/cli/src/_engine/actions.mjs),
fontes única compartilhada entre `bin/`, `discover.mjs` e o validador de
contrato. Cada nome de pasta intermediária **é** o contrato semântico:

| Action | Significado |
|---|---|
| `check` | Read-only. Inspeciona estado, retorna ok/warn/error. |
| `make` | Cria artefato (spec, issue, scaffold). |
| `sync` | Sincroniza estado (branch, PR, worktree, milestone). |
| `run` | Executa processo (build, deploy, dev server). |
| `list` | Enumera (agentes, plugins, specs). |
| `create` | Cria recurso externo (equivalente a `make`, usado em alguns domínios). |
| `guard` | Protege invariante local (ex.: guarda anti-colisão). |
| `phase` | Avança/inspeciona a fase da sessão do agente (ex.: `agent phase next`). |

### 4.2 Domínios existentes

Parseados do disco em tempo real por `discoverAll()` — são os diretórios de
`packages/cli/src/` que **não** estão em `IGNORED_DIRS`:

| Domínio | Responsabilidade |
|---|---|
| `agent/` | Gestão de worktrees, personas, radar de colisão, guarda anti-colisão |
| `build/` | Build do app consumidor (api-json, schemas-jsonld, sitemap, prerender) |
| `content/` | Validação de conteúdo (frontmatter, slugs, encoding, links internos) |
| `docs/` | Scaffold de especificações (`docs/make/spec`) |
| `functions/` | Checks estruturais de Cloudflare Functions |
| `github/` | Integração com GitHub: check (board, branches, cycle, PR), sync (milestone, subtasks, PR) |
| `release/` | Pipeline de release (conventional, registry, targets) |
| `setup/` | Pré-checks de ambiente (tokens, Cloudflare, Coolify) |
| `tools/` | Ferramentas auxiliares (`make flaw` para o inventário de falhas) |
| `wrangler/` | Wrangler/Cloudflare (status, dev, deploy) |

### 4.3 Entry-point e dispatch

[`bin/senescal.mjs`](../../../packages/cli/bin/senescal.mjs) aplica a
heurística domain-first: se `argv[1] ∈ VALID_ACTIONS`, os três argumentos
viram `(domain, action, subcommand)` e o dispatcher delega ao runner, que
usa `discoverPlugin()` + `runPlugin()`. Comandos meta (`list`, `status`,
`check <domain>`) são tratados antes desse dispatch.

---

## 5. Regras práticas `[MOLDE]`

### 5.1 Adicionando um comando novo

1. Crie o arquivo em `src/<domain>/<action>/<subcommand>.mjs`.
2. Implemente o `export default` com `run(ctx)`.
3. **Só.** Não edite factory, não adicione em array, não registre em lugar
   nenhum. Rode `senescal list <domain>` — o comando aparece.

### 5.2 O que **NÃO** fazer

- ❌ Criar subpastas fora das actions válidas (ex.: `src/foo/helpers/`).
  Serão ignoradas — e se o nome colidir com um domain reservado, podem
  enganar o discovery.
- ❌ Editar `discover.mjs` ou `actions.mjs` para "registrar" um comando. O
  motor não é um registry.
- ❌ Nomear arquivos com caracteres fora de `[A-Za-z0-9_.-]`. `isSafeName()`
  rejeita e o plugin vira "comando desconhecido".
- ❌ Colocar plugins fora de `src/` — o motor ancora em `SRC_DIR` e rejeita
  paths que escapam.

### 5.3 O que fazer ao adicionar uma **action** nova

Action nova (por exemplo, `deploy/`) é mudança de contrato, não de plugin.
Exige:

1. Adicionar o nome em `VALID_ACTIONS` no
   [`_engine/actions.mjs`](../../../packages/cli/src/_engine/actions.mjs)
   — fonte única.
2. Atualizar a tabela de ações neste documento e na
   [`visao-geral.md`](../visao-geral.md).
3. Atualizar o help em `bin/senescal.mjs` se a action for
   domain-first-eligible.

---

## 6. Exemplos reais `[ESPECÍFICO — senescal]`

### 6.1 Trecho do motor (`discover.mjs`)

O coração da descoberta é um loop de três níveis. Abaixo, o recorte que
mostra o filtro de actions válidas e a leitura de arquivos `.mjs`:

```js
// _engine/discover.mjs — discoverAll()
for (const domainEntry of domainDirs) {
  if (!domainEntry.isDirectory()) continue;
  const domain = domainEntry.name;
  if (IGNORED_DIRS.has(domain)) continue;
  if (domain.startsWith('_') || domain.startsWith('.')) continue;

  const domainDir = nodePath.join(SRC_DIR, domain);
  for (const actionEntry of await fsPromises.readdir(domainDir, { withFileTypes: true })) {
    if (!actionEntry.isDirectory()) continue;
    const action = actionEntry.name;
    if (!VALID_ACTIONS.has(action)) continue;       // ← fonte única

    for (const subEntry of await fsPromises.readdir(nodePath.join(domainDir, action), { withFileTypes: true })) {
      if (!subEntry.isFile()) continue;
      if (!subEntry.name.endsWith('.mjs')) continue;
      const subcommand = subEntry.name.slice(0, -4); // remove .mjs
      // ... importa, extrai metadados, push no results
    }
  }
}
```

### 6.2 Um plugin concreto (`agent/check/list.mjs`)

O contrato de default export:

```js
// src/agent/check/list.mjs
export default {
  name: 'agent-check-list',
  description: 'Lista os agentes ativos ...',
  severity: 'warn',
  when: ['manual'],
  async run(ctx) { /* ... */ },
};
```

Esse único arquivo, por existir em `src/agent/check/list.mjs`, vira
automaticamente o comando `senescal agent check list`. Nenhum outro lugar
no repositório sabe que ele existe — até alguém rodar `senescal list agent`.

### 6.3 O manifesto gerado

[`plugin-manifest.json`](../../../packages/cli/.plugin-manifest.json) é a
saída materializada do discovery (gerada pelo script de postinstall —
ver §3.2 —; o discovery só a lê e invalida). Cada entrada tem `domain`/`action`/
`subcommand`/`pluginPath` **derivados do caminho**, não declarados no plugin.
O plugin só declara `description`, `severity`, `when` e `run()`.

---

## 7. Como isso se replica em outros repos `[MOLDE]`

Para adotar este princípio num CLI diferente:

1. **Escolha a convenção de 3 níveis.** A forma `domain/action/subcommand`
   não é sagrada — funciona porque tem granularidade suficiente e porque a
   action intermediária carrega significado semântico (`check` = read-only,
   `make` = cria artefato). Mas *alguma* convenção de 3 níveis é necessária
   pro motor genérico funcionar.
2. **Copie o motor.** `discover.mjs` é ~280 linhas, sem dependências
   externas, e já contém o cache-busting, o path safety e a leitura de
   manifesto. Adaptar é trocar `SRC_DIR` e `IGNORED_DIRS`.
3. **Defina `VALID_ACTIONS` como fonte única.** A lista de actions é o único
   ponto que exige edição manual quando o vocabulário do CLI evolui.
4. **Documente a lista de domínios** em doc de arquitetura — os domínios
   nascem do disco, mas um leitor novo precisa do mapa antes de sair
   explorando.
5. **Resista à tentação de adicionar um "registro explícito"** "só para
   ajudar o discovery". Se você precisar disso, o princípio está furado —
   volte ao §2.
