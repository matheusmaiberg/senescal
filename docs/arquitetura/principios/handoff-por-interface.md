# Handoff por interface, não por paste

> **Entry-point:** este é o princípio #4 da `visao-geral.md` (seção 4). Fonte
> canônica do diagnóstico: `packages/cli/docs/desacoplamento-pragmatico.md`
> §2 item 5. Este documento aprofunda o princípio e mostra como ele se
> materializa no código, nos agentes e nos comandos do CLI.
>
> **Replicação:** seções `[MOLDE]` são reutilizáveis por outros repos que
> adotarem a convenção. Seções `[ESPECÍFICO]` descrevem o senescal; outros
> repos as reescrevem com os próprios domínios/contratos.

---

## 1. O que é `[MOLDE]`

**Handoff por interface** significa: o que cruza uma fronteira (entre agentes,
entre módulos, entre processos) é **contrato**, não conteúdo. Em vez de colar
o corpo inteiro de uma issue no prompt de um subagente, você passa um
**ponteiro** (`#N + papel + task`) e deixa o subagente **buscar** o contrato
numa fonte canônica. Em vez de expor o objeto de domínio inteiro, você
desenha um **DTO enxuto** com só o que o outro lado precisa. Em vez de
escrever o template dentro do JavaScript, você coloca o template num arquivo
`.md`/`.mjs` e o código só o referencia.

Três variações do mesmo princípio:

| Fronteira | O que cruza | O que NÃO cruza |
|---|---|---|
| Entre agentes (orquestrador → implementor) | `#N + papel + task` | O body da issue colado no prompt |
| Entre módulos (domínio ↔ I/O) | O **port** (typedef + assert) | O facade de 700 linhas |
| Entre comandos (pipe CLI) | Envelope `--json` | Output humano-readable com ANSI |

---

## 2. Por que existe `[MOLDE]`

Dois problemas reais que este princípio resolve, em qualquer repo tocado por
IA:

**1. Contexto que estoura.** Subagentes têm janela finita. Colar o body de
uma issue-playbook (200–800 linhas de markdown com trechos de código) na
janela do orquestrador **e** na janela do implementador dobra o custo de
contexto e cria dois lugares para a verdade divergir. O mesmo vale para
colas de código-fonte no prompt: cada linha colada é linha que o modelo
precisa re-processar, e é linha que pode ficar stale sem ninguém perceber.

**2. Drift entre código e prompt.** Se o contrato que o agente lê vive como
string dentro de um `.mjs`, qualquer refatoração do contrato exige lembrar
de atualizar a string — e não há teste que pegue isso automaticamente. Se o
contrato vive num arquivo `.md`/`.mjs` próprio, o código o **lê** (ou o
comando o **emite**); a atualização é uma só, e o `tsc`/`node --test`
cobrem o caso.

A cura é uniforme: **a verdade mora numa fonte canônica; o handoff só
carrega o ponteiro.**

---

## 3. Os 4 mecanismos `[MOLDE]`

Quatro formas concretas do princípio se manifestar. Cada uma resolve um
tipo de fronteira; juntas cobrem o repo inteiro.

### 3.1 DTOs enxutos na fronteira

O que cruza a fronteira é um recorte do domínio, não o domínio inteiro.
Num comando CLI, o DTO é o **envelope `--json`** — só os campos que o
próximo comando precisa. Num port, o DTO é o `@typedef` JSDoc com as
capacidades que o caller efetivamente usa.

### 3.2 Ponteiros para o contrato

Em vez de colar o corpo do contrato no destino, passe a **referência**
(número de issue, path de arquivo, ID de recurso) e deixe o destinatário
**buscar** o contrato na fonte canônica. O contrato continua sendo o
contrato; o que muda é quem faz o *fetch* — e o fetch é determinístico.

### 3.3 JSON na fronteira, plain para o humano

Comandos que são consumidos por **outros comandos** emitem `--json`
(machine-readable, sem ANSI). Comandos consumidos por **humanos ou
agentes** emitem output plain legível. A flag `--json` não é default —
ela é a exceção para piping. (Fonte: `skills/senescal.md`, bloco
"Economia de contexto — NÃO use `--json`".)

### 3.4 Templates fora do JS

Personas de agente, hooks, skills e workflows **não** são strings dentro
de `.mjs`. São arquivos `.md`/`.mjs` próprios em
`packages/cli/templates/claude/{personas,hooks,skills,workflows}/` (personas renderizam em `.claude/agents/`). O
instalador (`src/setup/run/claude.mjs`; personas via `renderPersonas()` em
`src/setup/lib/personas-renderer.mjs`) só os **provisiona/renderiza**; o
conteúdo é revisão humana/IA independente do JS.

---

## 4. Como se manifesta no repo `[ESPECÍFICO — senescal]`

### 4.1 Agent packet (`check packet`)

O orquestrador **não** cola o body da issue no prompt do implementor.
Ele passa `#N + papel (implementor) + task + branch`. O primeiro passo
do implementor é:

```bash
senescal github check packet #N --role implementor
```

O comando (`src/github/check/packet.mjs`) resolve a issue, monta o
`ContextPacket` via `readContext()` e imprime o **recorte markdown do
papel** via `renderForRole()`. O papel define a fatia — o implementor
vê o que precisa para implementar; o `pr-reviewer` vê o que precisa
para revisar. A janela do orquestrador nunca carrega o body.

Do `src/github/check/packet.mjs` (comentário de cabeçalho):

> *"Wire fino sobre a Context Layer... o orquestrador passa só `#N +
> --role`; o contexto é EXPANDIDO pelo comando, não carregado pela
> janela dele."*

### 4.2 Contrato do agent (`github-implementor.md`)

No frontmatter do agent:

> *"Recebe issue_number, title e branch, mais um ponteiro pro contrato
> completo (check packet — o body-playbook chega por ele, não colado no
> prompt)."*

E no corpo, seção "Input":

> *"O orquestrador passa no prompt da tarefa `issue_number`, `branch`,
> `title` e um ponteiro pro contrato completo — SEMPRE rode isto
> primeiro: `senescal github check packet <issue_number> --role
> implementor`."*

### 4.3 Política do orquestrador (`senescal-orchestrator.md`)

Regra explícita:

> *"Handoffs carregam só `#N + papel + task` — NUNCA o body. O
> subagente auto-carrega seu contexto com `senescal github check
> packet #N --role <papel>` (recorte determinístico por papel, montado
> FORA da sua janela). A issue continua sendo o contrato — nunca
> dependa de memória entre subagentes."*

### 4.4 `--json` vs output plain

No skill `senescal.md`:

> *"Use `--json` apenas quando for encadear a saída em outro comando
> (pipe) ou quando precisar de saída machine-readable. A saída padrão
> já é legível; `--json` é útil para encadear comandos."*

### 4.5 Templates fora do JS

O diretório `packages/cli/templates/claude/` contém **6 personas (agents)
+ 3 bases `_base/` de herança** (as bases não são gravadas como agents —
são só templates de herança, `personas-renderer.mjs:13`), **13 rules em
`hooks/rules/`, 3 skills, 6 workflows** (medição de 2026-12-15 nos
diretórios) — todos `.md` ou `.mjs` próprios. O código do
senescal (`src/setup/run/claude.mjs` + `renderPersonas()` em
`src/setup/lib/personas-renderer.mjs`) só os provisiona/renderiza; o conteúdo é
revisável sem abrir JS. Quando um agent muda, o diff é no `.md`, não
dentro de uma string template-literal.

### 4.6 Marcadores canônicos (`github/lib/markers.mjs`)

O diário, o review e a spec usam marcadores HTML invisíveis do tipo
`<!-- senescal:journal -->` / `<!-- senescal:review c1 -->` como
**ponteiros** de estado dentro do body da issue. O módulo `markers.mjs`
é a **única** fonte que sabe construir/reconhecer esse formato — os
consumidores chamam `buildMarker()`/`parseMarker()`, nunca reescrevem o
formato. É handoff por interface no nível do parsing de string.

---

## 5. Regras práticas `[MOLDE]`

Decidir, num caso concreto, se é paste ou ponteiro:

| Situação | Faça | Não faça |
|---|---|---|
| O destino precisa do **conteúdo literal** (ex.: snippet de 3 linhas para ilustrar) | Cole, citando a origem | — |
| O destino precisa do **contrato inteiro** (issue, spec, port) | Passe o ponteiro (`#N`, path, ID) e mande buscar na fonte | Cole o body no prompt |
| O destino é **outro comando** do CLI | Emita `--json` | Emita output ANSI com tabelas |
| O destino é **humano ou agente** lendo direto | Output plain | `--json` por default |
| O texto é **prompt/persona** de agente | Arquivo `.md` em `templates/` | String template-literal no `.mjs` |
| O texto é **corpo de PR/issue** | `--body-file <arquivo>` | `--body "$VAR"` interpolado |

**Regra de ouro:** se você está escrevendo "cole o conteúdo de X no
prompt de Y", pare — existe quase sempre um ponteiro + fetch canônico.

---

## 6. Exemplos reais `[ESPECÍFICO — senescal]`

### 6.1 Handoff orquestrador → implementor (errado vs certo)

❌ Errado (paste do body):

```
Agente: "Implemente a issue #356. Body:
<cola 300 linhas de markdown aqui>
Crie a branch refactor/issue-356 e implemente."
```

✓ Certo (ponteiro + fetch):

```
Agente: "Implemente a issue #356 (papel: implementor).
Branch: refactor/issue-356.
1º passo: senescal github check packet 356 --role implementor"
```

### 6.2 Handoff entre comandos (pipe)

```bash
# O --json é justificado porque outro comando vai consumir:
senescal github check queue --milestone 9 --json \
  | jq '.next_ready | .number'

# Output plano quando o consumidor é o humano/agente:
senescal github check queue --milestone 9
# → Fila topológica... → próximo: #412 (READY)
```

### 6.3 Template fora do JS

Errado:

```js
// src/agent/personas.mjs
const IMPLEMENTOR_PROMPT = `Você é o github-implementor.
Recebe issue_number, title e branch...
# Input
...
`; // 80 linhas de string
```

Certo (é assim que o repo faz):

```
packages/cli/templates/claude/personas/github-implementor.md
  ← arquivo .md próprio, frontmatter YAML + body markdown
src/setup/lib/personas-renderer.mjs
  ← renderiza (extends/tokens/cor) para .claude/agents/; zero string de prompt
```

---

## 7. Como isso se replica em outros repos `[MOLDE]`

Para adotar o princípio num repo novo:

1. **Mapeie as fronteiras** do seu sistema: onde há handoff (agente →
   agente, módulo → módulo, comando → comando)?
2. **Para cada fronteira, pergunte:** "o que cruza é conteúdo ou
   contrato?" Se for conteúdo, veja se dá para virar contrato +
   ponteiro.
3. **Crie o comando de fetch canônico** equivalente ao `check packet`:
   um subcomando que, dado um identificador, emite o recorte relevante
   para cada papel.
4. **Tire templates de dentro do código.** Personas, prompts e hooks
   devem ser arquivos próprios, não strings. A revisão e a evolução
   ficam independentes do runtime.
5. **Default plain, `--json` sob demanda.** Output humano é o default;
   machine-readable é flag. Inverter isso gera ruído de parse e
   desperdício de tokens.
6. **Cobrança no revisor.** O `pr-reviewer` deve bloquear PR que
   reintroduza paste de body em prompt, string-template de persona, ou
   `--json` default.

Os invariantes valem para qualquer repo de coordenação IA+humanos:
a verdade mora numa fonte canônica; o handoff carrega só o ponteiro;
o contrato é tipo, não texto colado.
