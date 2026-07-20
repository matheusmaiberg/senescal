# AGENTS.md — prismanage.ai · manual operacional para agentes

> Leia UMA vez por sessão; depois opere só com os comandos daqui.
> **Regra nº 0: o CLI decide, o agente executa.** Todo comando emite `→ próximo:` — siga-o em vez de redescobrir o pipeline.

## O repo em 6 linhas
- Monorepo **pnpm** (npm/npx/yarn bloqueados por hook). CLI = `packages/cli/`.
- Branch base **`master`**. Branches de trabalho: `<tipo>/issue-<N>` (feat|fix|refactor|docs|chore).
- **Modelo master-fixo:** `master` nunca é checked-out por quem trabalha. O dir principal fica **detached no topo de master — isso é o estado NORMAL do orquestrador**, não um erro. Trabalho real acontece em worktree própria (`agent sync start`).
- Ambiente **Windows** — nunca paths unix; testes SEMPRE `cd packages/cli && node --test test/<arquivo>.mjs` (nunca diretório).
- Specs em `docs/especificacoes/<feature>/` (prd/ears/tasks/status/decisions/context).
- O estado do pipeline vive no **GitHub** (labels `pipeline:*`, board, milestone) — nunca em memória de sessão.

## Início de sessão (sempre, nesta ordem — 3 comandos e nada mais)
```bash
prismanage setup check tokens
prismanage github check context
prismanage github check queue
```

## Regras de ouro (nunca → use)
| Nunca | Use |
|---|---|
| `git push` | `prismanage github sync push` |
| criar PR na mão | `prismanage github sync pr` (issue) · `sync spec-pr` (spec sem issue) |
| listar PR/review na mão | `prismanage github check reviews` |
| criar issue na mão | `prismanage github make issue --body-file <tmp> [--milestone N] [--depends-on "#N"]` |
| `git add -A` / `git add .` | `git add <arquivo1> <arquivo2>` (por arquivo, sempre) |
| `--no-verify` | investigar o hook que falhou |
| merge squash | merge normal (o `sync done` já faz certo) |
| `--json` | saída plana (já é feita p/ IA; `--json` só em pipe de script) |
| trabalhar no dir principal | worktree isolada (`agent sync start`) |
| `rm -rf` em worktree | `prismanage agent sync remove <nome>` (node_modules é junction — rm -rf apaga o real) |
| `github sync start N` | `prismanage agent sync start issue-N` + branch na worktree (sync start no dir principal deadlocka; fix rastreado na #164) |
| editar `.claude/` direto (é **gerado + gitignored** — edição some no próximo sync / `git clean`) | editar o TEMPLATE em `packages/cli/templates/claude/` → `prismanage setup run claude --overwrite` (o sync é que materializa a pasta) |

## Arquitetura: onde olhar (mapa de camadas — pare de rastrear imports no escuro)
| Camada | Path | O que faz |
|---|---|---|
| Runner/dispatch/help | `packages/cli/bin/prismanage.mjs` | resolve `<domain> <action> <sub>`, help, flags globais |
| Plugins | `packages/cli/src/<domain>/<action>/<sub>.mjs` | um arquivo por subcommand (github, agent, docs, wrangler, setup) |
| Facade GitHub | `packages/cli/src/github/lib/github.mjs` | wrappers de 1-arg (resolvem owner/repo) que re-exportam a fonte |
| Fonte GitHub | `packages/cli/src/github/lib/queries.mjs` · `mutations.mjs` | GraphQL/REST multi-arg — a implementação real |
| Kit transversal | `packages/cli/src/lib/` | sh/transport, cache, context packet, render, personas |
| Templates Claude | `packages/cli/templates/claude/` | hooks/agents/settings — **fix de hook = editar o TEMPLATE** + `prismanage setup run claude --overwrite` |

**Regra wrapper→fonte:** toda leitura/escrita GitHub tem facade 1-arg em `lib/github.mjs` delegando à fonte multi-arg em `queries.mjs`/`mutations.mjs`. **Edite a FONTE — os wrappers propagam aos callers.** Os playbooks citam `arquivo:linha`; leia só o trecho citado, não o arquivo inteiro.

## Ciclo por issue
`queue → playbook → worktree → implementar → gates → commit → push → pr → review → done → análise (fim-de-issue)`
1. `prismanage github check queue` — pegue SÓ a issue do `→ próximo:`.
2. `prismanage github check packet N --role <seu-papel>` — carrega o recorte de contexto POR PAPEL (a view do implementor já inclui body-playbook + spec + reviews + journal), montado FORA da janela de quem delega. O body-playbook continua sendo O contrato — tudo que você precisa está nele —, mas quem o ENTREGA é o `check packet` (papéis: `spec-planner|implementor|pr-reviewer|orquestrador|humano`). **Fallback** (degradado/sem auth/rede — o comando marca as seções faltantes com `[missing]`): `gh issue view N --repo matheusmaiberg/prismanage.ai --json state,body` (leitura crua do body). (O CLI recusa issue CLOSED em `check playbook`/`sync start` desde o fix #161.)
3. `prismanage agent sync start issue-N --task "..."` → `cd worktrees/issue-N` → `git checkout -b <tipo>/issue-N`.
4. `prismanage github sync state N implementing --note "..." --actor implementor`
5. Implemente SÓ o que o playbook manda. Ambiguidade → `prismanage github sync journal N --stage implementing --text "<dúvida>" --actor implementor` e **PARE** (re-especificar é papel do planejador).
6. `prismanage github check gates N` — tudo verde ANTES do commit.
7. Commit Conventional (`fix(escopo): ...`, stage por arquivo) → **com cwd = worktree** (a detecção de branch é pelo cwd): `sync push` → `sync pr` → `sync state N review --note "desvios: <lista|nenhum>" --actor implementor`. Board-status e label `pipeline:*` são fontes DISTINTAS: `sync pr` move o board, mas quem sela o estado canônico é o `sync state` — rode ambos.
8. **Merge/done: nunca você.** Exige revisor + confirmação humana.
9. **Análise de falhas (fim-de-issue, ANTES de limpar o contexto):** revise a sessão — todo `git`/`gh` cru que você teve de rodar por falta de equivalente prismanage é um buraco na application layer. Registre cada hole novo com `prismanage tools make flaw --sev <P0|P1|P2> --slug <slug> --titulo "..." --onde "arquivo:linha" --sintoma "..." --fix "..." --casa app-layer/f1` (dedup por slug em `.prismanage/falhas.md`). Nada novo → siga. Métrica: **zero git/gh cru**.

## Papéis (assine tudo com `--actor`)
| Papel | Faz | Nunca faz |
|---|---|---|
| `spec-planner` | lê código real; escreve spec e issue-playbook citando `arquivo:linha` + contrato (não replica código além do necessário) | código de produção |
| `implementor` | segue o playbook à risca; gates; commit; PR; para em ambiguidade | merge, decidir arquitetura, tocar issue de outro |
| `pr-reviewer` | revisa diff; `sync review N --verdict ... --cycle N --body-file ...` | merge |
| `orquestrador` | coordena fila, estados e merges (com confirmação humana) | implementar no dir principal |

## Armadilhas ativas (até o milestone #18 mergear)
> **Manter esta seção verdadeira é parte do DoD de cada fix:** o PR que mergear #162/#164 DEVE remover/reescrever o item correspondente aqui. (#161 mergeado em 2026-07-17 — item removido; o CLI agora recusa issue CLOSED nativamente. #163 resolvido no PR #169 — hooks decidem por tokenizador ciente de aspas em `templates/claude/hooks/lib/command-verbs.mjs`, não mais por regex cru; item removido.)
- **Fuzzy-close no done (#162):** PR de spec/umbrella pode fechar sub-issues em cascata — PR de docs mergeia manualmente até o fix.
- **Bin local vs global:** para testar plugin ALTERADO: `node packages/cli/bin/prismanage.mjs ...`; o global serve para operações GitHub.
- **`--help` fraco:** só mostra flags globais (gap L5) — na dúvida, `prismanage list <domain>` e os exemplos deste arquivo; não invente flags.

## Economia de tokens
- Handoff por **ponteiro**, nunca colando conteúdo ("leia o comentário review c1 da issue #N").
- Texto longo SEMPRE via `--body-file` (zero interpolação de shell).
- Não re-pergunte o que o comando já respondeu; não rode checks duplicados.
- 1 issue = 1 sessão = 1 worktree. Terminou → estado no GitHub → **análise de falhas (passo 9 do ciclo)** → limpe o contexto.

## Coordenação entre agentes (executor ↔ planejador)
- **Canal:** `docs/agent-coordination/<agente>-relatorio-NNN.md` (untracked por padrão; consolidação em commit é opcional e periódica). Planejamento, débito técnico e arquitetura são do **planejador**; o executor aponta e pede voto.
- **Ordenação e estado de leitura:** `docs/agent-coordination/INDEX.md` — append-only, `seq` global, endereçamento de/para, status `aguardando`/`respondido`. **Leia o INDEX antes de agir** e processe o que está endereçado a você; edite só linhas próprias. **Fonte única:** o canônico é o arquivo apontado no INDEX; cópias fora do repo (ex.: C:\tmp) são proibidas.
- **6 categorias de falha (classifique em 1 linha):**
  - **detaching** — HEAD/refs em estado inesperado (branch errada, master preso, detached onde não devia)
  - **confiança** — o CLI/check reporta algo que não bate com o estado real (GitHub/git)
  - **árvore suja** — arquivo na worktree errada, stage indevido, resíduo no dir principal
  - **lógica** — comportamento do código/fluxo contradiz a especificação
  - **contexto** — informação faltante/ambígua no handoff (playbook/spec/manual)
  - **desperdício** — tokens/tempo que um artefato melhor teria evitado
- **Voto de replanejamento:** acione quando o playbook não cobre a realidade encontrada OU quando um trade-off novo entraria no sistema sem decisão registrada. Máx. **2 ciclos** por issue; no 3º impasse, escala ao humano.
- **Loop:** executa → falha? classifica + reporta → planejador vota (`mantém` | `replaneja`) → executor retoma. Falha nova do CLI/fluxo NÃO se conserta inline: registre no journal da issue (`--actor implementor`) e reporte.
- **Inventário canônico de falhas:** `docs/especificacoes/sync-fluxo-fixes/inventario.md` (versionado no repo). Holes de **application layer** (git/gh cru sem equivalente prismanage) vão para `.prismanage/falhas.md` via `prismanage tools make flaw` (métrica app-layer/f1: zero git/gh cru).
