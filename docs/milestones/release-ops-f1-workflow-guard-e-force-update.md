# release-ops/f1 — Workflow orquestrado + guard de sync de agents + force-update real

> **Milestone doc** — fonte de verdade da fase. Feature: `release-ops` (spec única cobrindo
> as Iniciativas B — workflow de release — e C — propagação forçada de atualização —
> combinadas por decisão explícita de acoplamento, ver "Por que uma spec só" abaixo) ·
> Prefixo EARS: `RO` · Papéis: orquestrador escreve o playbook direto → `github-implementor`
> implementa → `pr-reviewer` revisa.

## Por que uma spec só (B + C combinadas)

O pedido original tratou B (workflow de release) e C (propagação forçada + mensagem de
release) como iniciativas separadas, mas ligadas "pelo mesmo pipeline de release". Ao ler o
código real, a ligação é CONCRETA, não apenas temática — dois pontos de integração
verdadeiros:

1. **O readiness gate de B ganha uma checagem que fecha o loop com C** (pedido explícito do
   usuário): antes de liberar um release do target `cli`, `validateReadiness`
   (`release/lib/ready.mjs`) passa a verificar se os agents `.claude/` DESTE repo (dogfood)
   estão sincronizados com os templates publicados — se não estiverem, o próprio CLI que
   está sendo releasado estaria rodando com definição de papel desatualizada.
2. **A mensagem de release de C usa o CHANGELOG.md que o pipeline de B escreve**
   (`release/lib/conventional.mjs: renderChangelogSection`/`prependChangelog`) — não um
   sistema paralelo. `session-guard.mjs` (C) lê o MESMO `CHANGELOG.md` que `runReleasePipeline`
   (B) gera.

Sem essas 2 costuras, seriam 2 specs; com elas, uma spec só evita que a costura vire "detalhe
esquecido" numa dependência cross-spec frágil.

## Origem e estado atual (leitura obrigatória)

- `packages/cli/src/release/lib/pipeline.mjs` (`runReleasePipeline`) já orquestra
  prontidão→testes→versão→changelog→commit/tag→publish→push→GitHub Release. **Não
  recriar** — é a camada de execução determinística que o novo workflow (TG-01) invoca via
  CLI (`prismanage release run publish/pre`), nunca reimplementada.
- `packages/cli/src/release/lib/ready.mjs` (`validateReadiness`) já agrega TODOS os
  problemas de prontidão de uma vez (árvore limpa, branch, ahead/behind, `gh`/npm token,
  descrição do repo, commits releasáveis). TG-05 ACRESCENTA uma checagem, não reescreve as
  existentes.
- `packages/cli/src/setup/run/claude.mjs:216` — hoje `if (exists && !overwrite) { skipped...
  }` — comportamento IDEMPOTENTE por design (pula arquivo existente). TG-04 inverte o
  default (decisão do usuário, ver `## Decisões`).
- `.claude/hooks/session-guard.mjs` roda no `SessionStart`, já registra identidade e avisa
  colisão multi-sessão — TG-03 ACRESCENTA um aviso de release nova, no MESMO hook.
- `packages/cli/src/release/lib/conventional.mjs` já escreve seções de changelog
  (`renderChangelogSection`) mas não tem função de LEITURA (extrair uma seção existente por
  versão) — TG-02 adiciona essa função simétrica, no MESMO arquivo (dono único do formato).
- `packages/cli/package.json` `files: ["bin/", "src/", "hooks/", "templates/",
  "scripts/generate-plugin-manifest.mjs"]` — **`CHANGELOG.md` NÃO está incluído** no pacote
  publicado hoje. Achado real desta análise: sem corrigir isso, a mensagem de release (C)
  NUNCA funcionaria para um consumidor externo que instalou via `npm i -g @prismanage/cli`
  (só funcionaria em dev, dentro deste monorepo). TG-02 corrige.

## Objetivo

1. Um workflow orquestrado (`.claude/workflows/release-task.mjs`) que envolve o pipeline de
   release JÁ EXISTENTE num ciclo com checkpoint humano ANTES do publish real (mesma
   convenção já usada pro merge de PR).
2. `setup run claude` passa a SOBRESCREVER por padrão (força real, decisão do usuário — ver
   `## Decisões`), tanto neste repo quanto em projetos externos.
3. Uma mensagem de release nova, visível no início de sessão, reaproveitando
   `session-guard.mjs` (já roda a cada `SessionStart`) e o `CHANGELOG.md` que o pipeline de
   release já escreve.
4. Um novo gate de prontidão de release que fecha o loop com o item 2 (agents `.claude/`
   sincronizados antes de liberar o `cli`).

## Decisões

- **D-01 (force-update real, não uma versão "segura").** O usuário foi avisado do risco
  (pode apagar customização de um projeto externo sem confirmação prévia) e confirmou que é
  isso mesmo que quer. `setup run claude` passa a sobrescrever por padrão. Mantemos, no
  entanto, uma flag de escape EXPLÍCITA e não-default (`--preserve-existing`) — não é uma
  "versão segura" alternativa, é controle de emergência para quem precisa reverter
  pontualmente; não amolece o padrão. Documente esse trade-off na release note como
  **BREAKING**.
- **D-02 (checkpoint humano, não automação cega).** O workflow de release NUNCA publica de
  primeira: a primeira invocação computa e retorna o plano (`release run publish --dry-run`)
  e para; só publica de verdade numa segunda invocação com `confirm: true` explícito.

## Requisitos EARS

- **RO-001** — O sistema deve prover `.claude/workflows/release-task.mjs` com fases Ready
  (`release check ready`) → Plan (`release run publish/pre --dry-run`) → Publish (só com
  `confirm: true`, senão para em `awaiting_confirmation`) → Report.
- **RO-002** — `packages/cli/src/release/lib/conventional.mjs` deve prover uma função pura
  de LEITURA (`extractChangelogSection(content, version)`) simétrica à de escrita já
  existente.
- **RO-003** — `packages/cli/package.json` deve incluir `CHANGELOG.md` em `files`, para que
  consumidores externos (`npm i -g`) tenham o arquivo disponível.
- **RO-004** — O sistema deve prover um comando read-only (`agent check release-notes`) que
  compara a versão estampada no frontmatter de um agent instalado com a versão do pacote
  `prismanage` em execução, e — se divergente — retorna a(s) seção(ões) do `CHANGELOG.md`
  entre as duas versões. Ausência do `CHANGELOG.md` degrada graciosamente (sem seção, só o
  aviso de versão).
- **RO-005** — `.claude/hooks/session-guard.mjs` deve, no `SessionStart`, chamar o comando de
  RO-004 e imprimir o aviso de release nova (com a seção de changelog, se disponível) —
  fail-open, nunca bloqueia a sessão.
- **RO-006** — `setup run claude` deve sobrescrever arquivos existentes por padrão (força
  real). Uma flag explícita `--preserve-existing` restaura o comportamento antigo (pular
  arquivo existente) para quem precisar dele pontualmente.
- **RO-007** — `validateReadiness` deve, ao releasar o target `cli` a partir do diretório
  raiz DESTE repo, verificar que `.claude/agents/*.md` estão sincronizados com
  `packages/cli/templates/claude/agents/*.md` (mesma comparação de `frontmatterVersion` já
  usada por `setup run claude`) — reporta problema se divergente. Fora desse caso específico
  (outro target, ou raiz de outro projeto), a checagem é no-op (não se aplica).

## Sub-issues (ordem de execução)

| # | Task group | Depende de | EARS |
|---|---|---|---|
| **TG-01** | `.claude/workflows/release-task.mjs` | — | RO-001 |
| **TG-02** | `extractChangelogSection` + `CHANGELOG.md` em `files` + `agent check release-notes` | — | RO-002, RO-003, RO-004 |
| **TG-03** | `session-guard.mjs` — aviso de release nova | TG-02 | RO-005 |
| **TG-04** | `setup run claude` — força real por padrão + `--preserve-existing` | — | RO-006 |
| **TG-05** | `validateReadiness` — gate de agents-sync (dogfood) | TG-04 | RO-007 |

**Ondas:** 1ª = TG-01 ∥ TG-02 ∥ TG-04 (arquivos disjuntos) · 2ª = TG-03 (pós TG-02), TG-05
(pós TG-04).

## Definition of Done

- [ ] `release-task.mjs` executa Ready→Plan e para sem `confirm`; com `confirm:true` publica
      de verdade. → RO-001, D-02
- [ ] `extractChangelogSection` extrai a seção certa de um CHANGELOG multi-versão. → RO-002
- [ ] `npm pack --dry-run` (ou equivalente) confirma `CHANGELOG.md` no tarball. → RO-003
- [ ] `agent check release-notes` reporta divergência + trecho do changelog, ou degrada sem
      o arquivo. → RO-004
- [ ] `session-guard.mjs` imprime o aviso (fail-open, testável isolando o spawn). → RO-005
- [ ] `setup run claude` sobrescreve por padrão; `--preserve-existing` restaura o antigo. → RO-006, D-01
- [ ] Release do target `cli` neste repo com `.claude/agents/` divergente é bloqueado; em
      outro contexto, no-op. → RO-007
- [ ] CHANGELOG.md do release que entregar isto tem uma seção `⚠ BREAKING` citando a
      mudança de default do `setup run claude`.
- [ ] Gates verdes: `cd packages/cli && node --test`.
