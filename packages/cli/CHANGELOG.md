# Changelog

## Unreleased

### ⚠ BREAKING

- **cli**: `setup run claude` agora SOBRESCREVE arquivos existentes por padrão (era
  idempotente/pula por padrão). Efeito em projetos externos que já rodaram `setup run
  claude`: a próxima execução sobrescreve customizações locais em `.claude/` sem
  confirmação prévia. Use `--preserve-existing` para o comportamento antigo. (#289)

### Fixes

- **cli**: escritas no GitHub não mascaram mais o erro real. Quando o GitHub devolve
  5xx com corpo vazio, o `gh` (Go) imprime só `unexpected end of JSON input`; agora
  `gh api -X POST|PATCH|PUT|DELETE` roda com `--include` (status HTTP real), falha com
  `gh api <MÉTODO> <endpoint> falhou: HTTP 500 ... resposta vazia` + `fix_hint`
  acionável, e retenta transientes (5xx, corpo vazio, rede, rate limit com
  Retry-After curto) com backoff 1s/2s/4s (`SENESCAL_GH_RETRIES`, default 3;
  `SENESCAL_GH_BACKOFF_MS`; nomes legados `PRISMANAGE_GH_*` aceitos como fallback).
  Nunca retenta 4xx. Antes de repetir, verifica se o
  recurso já nasceu (comentário de issue, PR, issue criada) para não duplicar.
  Ponto único: `github/lib/gh-write.mjs` (via `sh('gh', ['api', ...])`)
- **cli**: `sync push`/`sync pr` mostram a linha do remoto em destaque
  (`! [remote rejected] <branch> (Internal Server Error)`) e retentam rejeições
  transitórias do servidor; non-fast-forward/branch protection/hook local continuam
  sem retry (`github/lib/git-push.mjs`)
- **cli**: erros marcados `expected` (ex.: `GhApiError`) saem como `✗ mensagem + Dica`
  em vez de "Erro não mapeado no plugin"

### Features

- **cli**: `github check pre-push` — gate de qualidade local antes do push. Roda em
  paralelo `pnpm --filter senescal lint` + `test` + `pnpm --filter vscode exec tsc
  --noEmit`. Fail-closed: se algum check não roda, push não segue. Bypass:
  `SKIP_PRE_PUSH=1 git push` ou `git push --no-verify`. Hook `pre-push.cjs` ajusta
  timeout (20s → 5min) e passa a bloquear quando plugin retornar `ok: false` (antes
  só avisava — fail-open) (#180)
- **cli**: `setup run claude` estampa `model:` no frontmatter do agent a partir de
  `agents.personas.<role>.model` (opt-in; sem config = comportamento atual) (#278)
- **agent-pipeline**: papel `test-author` (TDD) + `github check test-lock` — contrato de
  teste travado, opt-in via seção `## TDD` na issue (#274)

## v0.9.0 — 2026-07-07

### Features

- **cli**: issues-from-spec hierarquico por default (1 TG = 1 sub-issue) + assignee robusto (6b599d8)
- **cli**: provisiona node_modules na worktree (agent sync start) — junction/symlink desacoplado (cd8b5ab)
- **cli**: GC de worktrees — agent sync prune + reconciliacao registro x git x fs no agent check list (07e88e8)
- **cli**: guarda anti-colisao no workflow implement-milestone-issues (e2fb808)
- **cli**: versionamento de agents (senescal_version/agent_revision) + deteccao de staleness (21770c3)
- **cli**: --body-file/--depends-on em github make issue + parseDependsOn tolerante a heading (0d4976d)
- **cli**: templates .claude — Passo 0 (identidade) nos 4 agentes + fase Classify nas workflows (6940ce2)
- **cli**: diagnóstico de personas — checkPersonaTokens() + setup check personas (aa5a47b)
- **cli**: agent check persona/roster — leitura de identidade em runtime (04634c1)
- **cli**: github sync comment — plugin genérico de "postar como persona" (cdd95f7)
- **cli**: github sync review — header genérico + --role (persona) (21bccc3)
- **cli**: thread opts.shOpts em createIssueComment/patchIssueComment/listIssueComments (fdd04bf)
- **cli**: sistema de personas — mapa papel→identidade real, config-driven (782e63d)
- **cli**: sh/shAsync aceitam opts.env (base p/ identidade por persona) (4bfd84e)
- **cli**: list token-eficiente para IA, sem --json (4625b95)
- **setup**: setup-checks (env/next/wrangler/cloudflare) + sync de secrets Coolify/Cloudflare/GitHub (39c3df6)

### Fixes

- **agent**: prune nunca apaga diretório com ".git" (perda de dados) (eaec43e)
- **cli**: next_command + github-implementor worktree-aware (evita colisao de checkout) (498fc0a)
- **cli**: branch protection config-driven + --skip-protection no setup run github (4c49e81)
- **cli**: sync done robusto a detached HEAD apos merge de PR (0ad7723)
- **hooks**: resolver CJS reconhece .senescal/config.json (+ config.local, fallback legado) (38f6c0f)
- **hook**: check-secrets allowlist de host local no matcher de URL (correcao de falso-positivo) (3f3feec)

### Docs

- **json-to-text-output**: fecha D-01..D-04 (dono) — TG-01 desbloqueada (330b86a)
- **cli**: skill senescal.md — isolamento multi-sessao, personas/versao e uso de --body-file/--depends-on (d923be1)
- **cli**: documenta o schema agents.personas no template de config (9a1dd09)
- **spec**: PRD do rip-out global do --json (json-to-text-output) (d5af585)

### Chores

- provisiona GitHub Project #5 do senescal (setup run github --skip-protection) (4d502f9)
- **release**: npm v0.8.0 — sistema de personas GitHub por agente (91dca61)

### Outros

- Merge pull request #12 from matheusmaiberg/docs/json-to-text-prd (cd5052b)
- list compacto sem --json (token-efficient p/ IA) (ea4b028)

## v0.8.0 — 2026-07-04

### Features

- **cli**: sh/shAsync aceitam opts.env — base p/ identidade por persona (4bfd84e)
- **cli**: sistema de personas — mapa papel→identidade real, config-driven (782e63d)
- **cli**: thread opts.shOpts em createIssueComment/patchIssueComment/listIssueComments (fdd04bf)
- **cli**: github sync review — header genérico + --role (persona) (21bccc3)
- **cli**: github sync comment — plugin genérico de "postar como persona" (cdd95f7)
- **cli**: agent check persona/roster — leitura de identidade em runtime (04634c1)
- **cli**: diagnóstico de personas — checkPersonaTokens() + setup check personas (aa5a47b)
- **cli**: templates .claude — Passo 0 (identidade) nos 4 agentes + fase Classify nas workflows (6940ce2)

### Docs

- **cli**: documenta o schema agents.personas no template de config (9a1dd09)

### Resumo

Cada agente do pipeline (orquestrador, implementor, revisor) pode ter uma
identidade GitHub própria (nome, cargo, voz, conta real) configurada via
`agents.personas` no manage.config.json do projeto consumidor — o núcleo
nunca contém nomes reais nem credenciais. Backward-compat total: sem
`agents.personas` configurado, tudo se comporta exatamente como antes
(identidade única da sessão `gh auth login`, header de review inalterado).

## v0.7.0 — 2026-07-03

### Features

- **config**: .senescal/config.json como layout canônico (#10) (fe52583)
- **transport**: fetch nativo com fallback gh e REST paginado por Link header (#8) (86b24b7)

### Fixes

- **config**: auto-hospedagem ganha statusOptions sanitizado (forma completa, IDs vazios) — suite passa de qualquer cwd (5a20d40)
- **config**: updateManageConfig invalida o cache em vez de popular base-only (#10 review c2) (835e540)
- **config**: implement config.local.json merge, repo URL guard, and fix tests (#10 review c1) (f7472db)
- **context**: corta paginação de /actions/runs e encodeURIComponent no branch (#9 review c1) (ebe6f7d)
- **transport**: descontamina context.mjs e corrige E2 REST !resp.ok (#8 review c2) (7bc6c6e)
- **playbook**: paginar listMilestoneIssues com --paginate --slurp (#8) (51a71c2)

### Performance

- **hot-paths**: elimina spawns restantes de check context/milestones/reviews (#9) (a5a6ebf)
- **transport**: E1 migra hot-path context para execRESTAsync; E2 !resp.ok lança direto (#8 review c1) (76cbe12)
- **queries**: caminho reverso, early-exit, batch stateOf, fieldValueByName (#8) (14343ec)

### Outros

- Merge feat/issue-9 — hot paths sem spawns: config-first projectId, pr/run/reviews via REST (#9) (675a83c)
- Merge feat/issue-10 — config em .senescal/ (base + local overrides), migrate-config, auto-hospedagem, fail-loud (#10) (6891fbd)
- Merge feat/issue-8 — fetch nativo no transporte, fix paginacao milestones, otimizacoes de query (#8) (19fb798)

## v0.6.0 — 2026-07-03

### Features

- **agent**: adiciona --install e --no-env ao sync start (#7) (f5ae020)

### Fixes

- **agent**: --install via shell:true com args estaticos + runStreaming nunca lanca (#7 review c2) (0f48c80)

### Performance

- **context**: paraleliza spawns bloqueantes e funde GraphQL get-or-add (#7 review c1) (88f80f4)
- **queue**: paraleliza lookups de dependencias nativas em check queue (#7) (44eea22)
- **state**: paraleliza board + journal em sync state (#7) (0f1d35f)
- **auth**: memoiza requireToken() por processo e unifica ponto de cache (#7) (1116b0e)
- **profile**: instrumentacao SENESCAL_PROFILE=1 no transporte sh.mjs (#7) (721ed01)

### Docs

- **templates**: shift-left dos findings recorrentes — checklist do implementor, regra de cobertura de gates no planner, sobreposicao CI/re-review no orquestrador (4dc321f)

### Outros

- Merge feat/issue-7 — performance: profile, cache auth, paralelizacao real, fusao GraphQL, sync start --install (#7) (3a04542)

## v0.5.0 — 2026-07-03

### Features

- **sync-helpers**: adiciona parsePrNumber e normalizeStatus como helpers puros (#6) (364b802)

### Fixes

- **hooks,agent**: pre-push isenta deleções + chicken-and-egg; agent apaga dir (#6) (d1872b7)
- **github**: corrige 5 bugs de sync/check (items 1-6 issue #6) (b1d5a28)
- **templates**: pr-reviewer ganha Write — protocolo de arquivo do parecer exige criar review-c<N>.md (#3) (b3f79ab)

### Outros

- Merge feat/issue-6 — Kimi v2 CLI + bugs de campo (#6) (8c04dc3)

## v0.4.1 — 2026-07-03

### Fixes

- **agent**: exclude do .agent-owner com git-path absoluto (Windows) e best-effort nunca mudo (#3) (edd025c)

## v0.4.0 — 2026-07-03

### Features

- **cycle**: check cycle + gaps v0.3.0 (#5) (071556a)

### Outros

- Merge feat/issue-5 — check cycle (metricas deterministicas) + gaps v0.3.0 (#5) (ae4cfb3)

## v0.3.0 — 2026-07-03

### Features

- **actors**: atores nos comentários + plugin sync review assinado (#4) (33899d6)

### Fixes

- **actors**: valida ator antes de efeitos colaterais + limite de body no review (#4 review c1) (c0df59a)

### Outros

- Merge feat/issue-4 — atores nos comentarios + sync review assinado (#4) (f5a56da)

## v0.2.0 — 2026-07-03

### Features

- **journal**: diário incremental de implementação por issue (#2) (6cfad57)

### Fixes

- **journal**: fronteira de entrada por heading precedido de linha em branco (#2 review c2) (5d1cff2)
- **journal**: aplicar correções do review c1 (#2 review c1) (078b4d8)
- **cli**: import de readFileSync no bin (--version mostrava 0.0.0 via fallback) (18d119e)

### Outros

- Merge feat/issue-2 — sync journal: diario incremental de decisoes na issue (#2) (2edf698)

## v0.1.1 — 2026-07-03

### Fixes

- **github**: check ears expande ranges (PMS-001..003) + --issue como alias do posicional (auditoria Kimi #2, #4) (9228424)
- **cli**: --version le do package.json; console-check ignora codigo vendorizado (api-reference/, vendor/) (0b4b1ed)

## v0.1.0 — 2026-07-03

### Features

- **github**: board Projects como espelho automático do pipeline (1c3f24b)
- **release**: domínio de release desacoplado (ports & adapters) + workflow plan-milestone (ab896a4)
- **cli**: DRY interno + preflight de tokens + estado por labels + milestone-from-spec (92e41fb)
- **cli**: pipeline determinístico — queue, playbook, gates, ears, deps nativas (e45d81b)
- **templates**: convenção de milestones + workflows determinísticos + design specs-as-milestones (a8af34b)
- **templates**: política determinística de modelos + agente spec-planner (c704b84)
- **cli**: output determinístico p/ agentes + lookup de issues fora do board (78cf2af)
- **cli**: setup run claude — provisiona a integração Claude Code num projeto (f6b1c5c)
- **cli**: torna URLs de infra (Coolify/PocketBase) config-driven (41e95f0)
- **cli**: config-driven plugins (26d141e)
- **cli**: config-driven hooks (c5cf079)
- **cli**: config-driven core (3ffd9c9)
- **senescal**: modelo master-fixo — dir principal detached, merges sempre-ff (881dc63)
- **senescal**: exibe milestone ativo e doc com cache em status, check e context (20a24dd)
- **senescal**: adiciona dominio wrangler com status, dev e deploy multi-env (9959f4c)
- **payments**: persistir gateway_slug e gateway_response no booking (#354) (38aac32)
- **github**: criar issue pai a partir do PRD e sub-issues a partir de tasks.md (#361) (464d9a9)
- **github**: milestone ativo sincronizado com GitHub + dashboard de plano (#358) (26c0d00)
- **github**: criar issue pai a partir do PRD e sub-issues a partir de tasks.md (#350) (841fc4a)
- **github**: PR com body gerado de tasks.md e sub-issues herdando metadados (#349) (ae04379)
- **github**: milestone ativo sincronizado com GitHub + dashboard de plano (#348) (3a7cc09)
- **senescal**: validar campos vazios/inválidos em issues, PRs e specs (#347) (8ab5ddc)
- **agent**: comando guard here e skill anti-colisao para Kimi/Claude (bc01e95)
- **github/check**: adiciona --agent-format em context.mjs (8f7fcb0)
- **github/check**: exibir link para doc de milestone ativo no output (cdc226a)
- **github/sync**: milestone-doc-sync.mjs — atualizar frontmatter do doc de milestone automaticamente (a232937)
- **github/check**: exibir link para docs/milestones/ no check context (1ce2338)
- **github/sync**: milestone-activate — expor previous_milestone e substituição (99fc1e0)
- **github/sync**: criar milestone-activate.mjs — ativar milestone existente (79fecca)
- **github/sync**: milestone-close — fechar milestone por substring do título (0160044)
- **github/sync**: implementar GitHub Milestones — planning layer + opt-in gate (8f24855)
- **github/check**: context exibe últimos 3 erros de CI (97b8b7e)
- **github/project**: sincroniza PR com projeto via senescal (a646965)
- **github/sync**: PR com metadados ricos, spawnSync e fix owner (94470fd)
- **setup/run/github**: guia criação das 3 views do Project + abre browser (454dd71)
- **setup/run/github**: integra merge settings + branch protection no setup padrão (8e7310e)
- **senescal**: adiciona action `create` + setup create github-branch-protection (41c33f5)
- **docs**: adiciona tests.md ao núcleo de specs (config-driven) (7896a42)
- **senescal**: detecta colisão multi-sessão no pre-commit (#158) (4ae4f37)
- **issues**: github check pr-issues — cross-check issues vs branch pré-PR (c1661d2)
- **issues**: github check pr-issues — lista issues vinculadas ao PR (902310d)
- **issues**: github make issue — cria issues ricas via gh issue create (58bcfc9)
- **issues**: lib/issues.mjs + bloco issues em manage.config.json + testes (9b42dfe)
- **senescal**: hooks anti-colisao do Claude Code (SessionStart + PreToolUse) (af2cc55)
- **senescal**: agent check session — radar de colisao multi-sessao (078697e)
- **senescal**: convencao de specs vira config central (per-projeto) (0f45614)
- **senescal**: tira da IA a criacao das specs (ela preenche) (de61bfe)
- **docs**: repointa o check prds p/ docs/especificacoes (painel Obsidian-aware) (#148) (30fd35c)
- **build**: reimplementa IndexNow dominio-agnostico (sitemap + key do config/env) (bc27faa)
- **tools**: validador de plugins roda no pre-push (gate automatico) (1974048)
- **tools**: check plugins — valida o contrato de todos os plugins (4a00fd6)
- **senescal**: '<dominio> check' roda todos os checks + --help lista dominios (a64a9ba)
- **setup**: runs de pocketbase, cloudflare e coolify (07eaddc)
- **setup**: checks de cloudflare, coolify e pocketbase (5223239)
- **setup**: dominio setup + github (check + run) (f48a3c9)
- **github**: resolve Project pelo titulo (= nome do repo) (927beb0)
- **senescal**: fonte unica de config em manage.config.json (efb665e)
- **booking**: promove camada channel-manager (webhook/locks/cron/provisioning) + engine beds24 (086f976)
- **templates**: adiciona 7 templates de spec importados do fimdatrilha (1df2558)
- **rooms-admin**: editor de quartos modo fácil + seed atualizado (ebc520d)
- **quartos**: galeria de ate 5 fotos por quarto (upload + acervo) + carrossel no site (#78) (645bb19)
- **quartos**: vitrine vira 7 quartos individuais (1 card por apartamento) [Fase 1] (#72) (8daf870)
- **vitrine**: site le os quartos do painel (PocketBase) — autonomia total do Gui (#69) (71cfb8f)
- **quartos**: disponibilidade por data + anti-overbooking + bloqueio do dono (#65) (3232cfc)
- **manage**: agent sync start nasce de origin/<integracao> via auto-fetch (6b87f43)
- **manage**: helper git compartilhado com auto-fetch (lib/git.mjs) (86a78db)
- **manage**: comandos agent merge, finish e remove (0c35415)
- **manage**: comandos agent start, list e status (cf4bdf2)
- **manage**: lib de worktrees para multiplos agentes (c8abaa5)
- **rooms-admin**: seed-room-types aceita login de superuser (email/senha), nao so token (b059665)
- **rooms-admin**: vitrine room_types (3 tipos) - modelo, seed, endpoint publico, collections (23b93c0)
- **rooms-admin**: Fase 0 - merge nao-destrutivo no seed (preserva edicoes do dono) (9acebb1)
- **reservas**: registra reserva no PocketBase e conecta webhook Pagar.me (#23) (7674532)
- **rooms**: seed dos 10 quartos + estrutura de preço dinâmico via specialPeriods (#22) (dc19f93)
- **casamento**: galeria mosaico-airbnb + AIEO completa (alt SEO, schemas, lightbox enriquecido) (#16) (96042d1)
- **casamento**: galeria hero com carrossel + landing standalone + 44 fotos (#14) (f6e2be8)
- sistema de notificações para VSCode avançado (ad4c232)
- implementar YamlConfigLoader com validação de segurança (ADR-001) (20af36d)
- adicionar seção recursos ao caminhos.yaml (6418661)
- v1.0.0 - Agent Filtering, Windows Compatibility, Complete i18n (768793e)
- corrigir design Universal Agent Framework - orquestração CLI (20a76f0)
- implementar Universal Agent Framework + Sistema Modular PRISMA (cba1629)
- traduzir biblioteca de conhecimento completa para português (92ccda6)
- adicionar documentação e stories PRISMA (a59b0dc)
- adicionar templates traduzidos para português (4fe26d0)
- adicionar biblioteca de conhecimento PRISMA (7c54a09)
- adicionar times e organização PRISMA (8b4a4cb)
- adicionar estrutura base dos agentes PRISMA (dcd71c3)
- Complete PRISMA system migration from BMAD 🚀 (6b1ee2e)
- complete BMAD to PRISMA system migration (3dc1e36)

### Fixes

- **release**: não vazar SENESCAL_ROOT para o npm filho (contaminava testes) (831606d)
- **release**: npm via npm-cli.js + node (EINVAL de .cmd no Node >=20 do Windows) (24959aa)
- **cli**: corrige path obsoleto em perf.test (scripts/→bin) (eac7809)
- **cli**: loader seta cfg._root + orchestrator usa resolveProjectRoot (single-source completo) (16daa20)
- **senescal**: ignora nonce .agent-owner e refina fix_hint de session p/ feature branch (bf89398)
- **senescal**: sync pr resolve issue pelo numero da branch (#483) (e6147e2)
- **senescal**: corrige sincronizacao de issues, sub-issues e PRs com GitHub Project (34966a3)
- **senescal**: sync pr usa milestone ativo local ao criar PR (e57dbae)
- **cloudflare**: corrige nome do projeto Pages para fimdatrilha-website (b0e5365)
- **senescal**: corrigir milestone object no github sync pr (d52a422)
- **github**: github sync done usa merge normal e valida CI/review (#362) (08808da)
- **github**: branch <type>/issue-<N> e PR com milestone/assignee (9448ebf)
- **github**: corrigir STATUS_OPTIONS/TYPES duplicados e validar config do GitHub Project (db7ab5f)
- resolve conflito de merge com master em milestones.mjs (05520d4)
- **senescal/check**: normalizar diacríticos no milestoneSlug (5b20e18)
- resolver conflito de merge com master — facade completa sem graphql.mjs (87f7c30)
- resolver conflito de merge — preserva diagrama de camadas do master em github.mjs (9f790ab)
- **github/lib**: adicionar addItemToProject e updateDraftIssueBody em github.mjs (b9eee5d)
- corrige imports de requireToken para lib/auth.mjs em todos os consumidores (151b727)
- **mutations**: corrige import path de transport/graphql.mjs para graphql.mjs (413ca10)
- **github/sync**: corrigir nome do subcomando em milestone-activate.mjs (691aac0)
- **github/check**: status.mjs usar ghCli() e corrigir variável result undefined (linha 73) (7b85f0e)
- **github/check**: status.mjs filtra projeto em JS em vez de interpolação no jq (83222c2)
- **setup/github**: corrige payload de branch protection (contexts, não checks) (fa50f5a)
- **hooks**: conserta entrypoints dos git hooks + comando de wiring (sem ativar) (10c68ba)
- **senescal**: blinda scaffolder + extractFrontmatter (review) (4e12915)
- **build**: importa pickForContext em build/check/sitemap (quebrava check build/CI) (3372d48)
- **build**: feriados pula gracioso se fetch-feriados.mjs ausente (10b7c0d)
- **config**: canonico www.fimdatrilha.com.br (alinha IndexNow/sitemap/llms) (6c87753)
- **build**: corrige refs ao plugin removido 'build make sitemap' (review multi-agente) (3027381)
- **config**: aponta analytics/screenshot/marker p/ fimdatrilha (resto do drift) (b723c3c)
- **plugins**: corrige contrato flagrado pelo validador (8279bf2)
- **senescal**: check <domain> detecta --json/--verbose/--pretty em qualquer posicao (7b29611)
- **pagamento**: servidor cobra o preco do painel (PocketBase), nao o hardcoded (#73) (3c2fae3)
- **manage**: troca git pull perigoso por fetch no github sync done (d9fac5b)
- **seed**: preserva media (capa/galeria) enviada pelo dono no merge (cbdcaa1)
- corrigir paths WSL/PowerShell e modularizar configurações (ccbb5a4)

### Performance

- **senescal**: busca milestone individual em getActiveMilestoneDocPath (f4f3d52)

### Refactors

- **cli**: limpa packages/cli (só CLI-CORE) + refs internas scripts/→senescal/ (4ba9b5e)
- rebrand prisma → senescal (mantém ID Marketplace matheusmaiberg.senescal; BREAKING .prisma/→.senescal/) (2bd7e7e)
- **senescal**: engine validation + result schema (#472) (990815c)
- **senescal**: contexto de agentes — campos estruturados, fonte única e doc de milestone (2214578)
- **senescal**: robustez deterministica no CLI (fb56af7)
- **scripts**: melhora performance do senescal (18a28b9)
- **senescal**: corrigir bugs de contexto, output e documentação desatualizada (96b5171)
- **github**: context lista todos os milestones e skill remove --json (fc16c18)
- **github**: adiciona getMilestoneDocPath em milestones.mjs (cbd2b78)
- **github**: migrar 8 plugins restantes de lib/auth.mjs → lib/github.mjs (320990a)
- **github/lib**: completar lib/github.mjs — facade com config injetado de queries.mjs + mutations.mjs (143a988)
- **github/check**: adiciona supports_dry_run: false em todos os plugins check/ (ca90c95)
- **github/lib**: consolidar graphql.mjs — remover duplicação com mutations.mjs (4478cdc)
- **github/sync**: integrar withRetry em start.mjs — remover setTimeout hack (d0633ba)
- **github**: migrar auth.mjs de execSync para ghCli() de sh.mjs (ab3041f)
- **github**: re-exportar addItemToProject e updateDraftIssueBody via github.mjs (c61e138)
- **github**: migrar auth.mjs de execSync para ghCli() de sh.mjs (e07bd86)
- **github/lib**: criar lib/auth.mjs — extrair requireToken e getProjectId (a42241c)
- **github/lib**: criar lib/queries.mjs — extrair find* e listProjectItems (7df6503)
- **github/lib**: criar lib/github.mjs — facade Camada 3 com config injetada (14ea29f)
- **github/lib**: criar lib/mutations.mjs — moveToStatus, setDate, setType + withRetry (56c2277)
- **github/lib**: extrair lib/transport/graphql.mjs — isolar execSync (48467d1)
- **github/lib**: text.mjs sem deps internas — inferType recebe typeOptions (ddaafcb)
- **github/lib**: remover runSync de sh.mjs — eliminar último execSync legado (dc14666)
- **github/check**: pr-issues.mjs substituir spawnSync local por ghCli() (377eb8e)
- **github/check**: pr-issues.mjs substituir spawnSync local por ghCli() (ba77872)
- **github/lib**: remover runSync de sh.mjs — eliminar último execSync legado (f7a5e36)
- **github/make**: documenta uso de sh() no header de issue.mjs (e31a1f6)
- **github/sync**: on-pr-open usa ghCli() de sh.mjs + cria milestone-activate (63e9948)
- **github**: substituir spawnSync/runSync por sh()/ghCli() em done.mjs e make/issue.mjs (c49f4b0)
- **github**: extrair resolveIssueOrDraft para graphql.mjs (3596639)
- **github**: extrair fetchAllProjectItems — eliminar loop de paginação duplicado 3x (4c79902)
- **github**: remover re-exports legados de graphql.mjs (382aae2)
- **github**: extrair lib/text.mjs com slugify e inferType (2190a64)
- **github**: mover getCurrentBranch e runSync de graphql.mjs → sh.mjs (0f98a39)
- **github**: substituir sleep hack por await setTimeout em start.mjs (37154bd)
- **github/check**: extrair ghCli() de context.mjs e reviews.mjs (eb7822f)
- **github**: migrar pr.mjs e push.mjs para sh() (56f0609)
- **github**: migrar start.mjs e update-desc.mjs para sh() (54db5f3)
- **github**: criar lib/sh.mjs — único ponto de shell seguro (ad2592d)
- **github/check**: status.mjs usar requireToken() e remover execSync manual (59a085a)
- **github**: substitui runSync por spawnSync em update-desc.mjs (f76f0d4)
- **github**: substitui interpolação shell por spawnSync em start.mjs (2c8cc52)
- **setup**: extrai branch-protection para lib compartilhada (b04c95b)
- **build**: remove build path de turismo (sitemap/CATEGORIES/LANGS) (af1b970)
- **build**: senescal defere ao build canonico do app; remove legado vemprailhadomel (7167303)
- **senescal**: consumidores leem do config unico (bdb44cb)
- **senescal**: renomeia o CLI manage -> senescal + remove engine legado (29cabeb)
- **functions**: organiza Pages Functions em pastas por dominio (#123) (3d49166)
- rename extension from prisma to senescal (ad65071)
- remover comentários do caminhos.yaml (ca75b72)
- consolidar caminhos.yaml em duas seções principais (6737126)
- reestruturar caminhos.yaml com objetos aninhados (703a71d)
- renomear paths.yaml para caminhos.yaml (ac4ed43)
- reorganizar comandos em subpasta /prisma (392cc38)
- corrigir comando /nova-especificacao para invocar agente prisma (560e2ab)
- remover arquivos antigos do BMAD e atualizar configurações (31fac18)

### Docs

- **senescal**: atualiza cabecalho do sync pr para o novo fluxo de resolucao (#483) (34b0e0f)
- **github**: adicionar diagrama de camadas em lib/github.mjs (99862e0)
- **senescal**: documenta a guarda anti-colisao (skill + README) (43bb82a)
- reformular README.md para refletir PRISMA v4.0 (7179175)

### Chores

- **vscode**: renomeia workspace para senescal-vscode (conflito com o pacote npm do CLI) (89b804f)
- **cli**: renomeia pacote para 'senescal' (unscoped — org @senescal nao existe no npm) (126f8d3)
- ignora .env (secrets locais) (25c3e56)
- **cli**: neutraliza branding fimda residual no pacote (ce90138)
- **cli**: comentários de header dos hooks scripts/hooks→senescal/hooks (nit do review #513) (f257475)
- lockfile root do workspace + normaliza line-endings do bin (f293d84)
- monorepo layout — extensão movida p/ packages/vscode + workspace root (9821a1e)
- versão 0.0.1 (pré-release — público mas não é versão final) (81a5069)
- **scripts**: atualiza exemplo de slug no comentário e ignora manifesto (9dd4141)
- **scripts**: remover testes órfãos e ajustar suite de testes (#369) (36ce6d8)
- **payments**: ajusta webhook Pagar.me conforme review (98ce5a1)
- **scripts**: remover testes órfãos e ajustar suite de testes (#367) (9386e20)
- **payments**: script para configurar webhook Pagar.me via API (7164720)
- **config**: remove _note legado do githubProject + vincula project ao repo (eb50d43)
- **infra**: move scripts/beds24 → infra/beds24 (#156) (a1f1320)
- **senescal**: aposenta o sistema flat de PRDs (docs make prd + prd-convention) (87774b8)
- **senescal**: MANAGE_DEBUG -> SENESCAL_DEBUG (consistencia pos-rename) (9fa8e03)
- **build**: remove factories orfas de scripts/app/build (010850b)
- **build**: remove plugin fetch-cms (Payload descontinuado, migrado p/ PocketBase) (898084c)
- **manage**: checkers de estrutura — required_files (specs) + functions structure (eb53ff2)
- **env**: script de scaffold do .dev.vars + gitignore .dev.vars* (4fbf19f)
- **docs**: limpa pastas legadas + migra PRD Páginas Institucionais (cbe6f79)
- **merge**: resolve conflitos rooms-admin vs gallery (origin/master) (96e2951)
- **manage**: adiciona config do dominio agent e ignora worktrees/ (71725a4)
- adicionar manage CLI do vemprailhadomel.com.br (#1) (d5d9233)
- removidos configuracoes em locais errados (41be9af)
- limpar relatórios obsoletos do diretório .prisma/relatorios (633adf1)
- limpar arquivos obsoletos e reorganizar estrutura PRISMA (ab88fe5)
- adicionar arquivos finais da migração PRISMA (6fe7f5a)
- finalize PRISMA system migration (7b17445)

### Outros

- harden #475 — sanitiza fixture (sem vazar IDs do fimda) + teste do resolver root.mjs (2155740)
- **cli**: sanitiza fixture (#475) + teste do resolver + asserções estruturais (6eda935)
- config-driven CLI (#475) — root resolver + paths de config + fail-loud, multi-projeto (344bb5a)
- Add 'packages/cli/' from commit '990815cbaf2ecf4872d2a130fb55ebf39478885e' (3e46dad)
- Merge branch 'agent/master-fixo' into HEAD (9928d96)
- **senescal**: aumenta thresholds de performance para evitar flakiness em rede lenta (9eade9e)
- **payments**: runbook e helper de smoke test de cartao (ca491d3)
- Merge pull request #364 from groufy/feat/issue-354 (866ff2e)
- Merge remote-tracking branch 'origin/master' into merge-363 (b4dbe0f)
- Merge remote-tracking branch 'origin/master' into merge-360 (4e0eb46)
- Merge remote-tracking branch 'origin/master' into merge-357 (ceb0899)
- Merge remote-tracking branch 'origin/master' into merge-352 (1a38907)
- Merge remote-tracking branch 'origin/master' into feat/issue-343/senescal-guard (9887574)
- Merge pull request #259 from groufy/refactor/issue-248 (e83a0b3)
- resolver conflito com master e adicionar exports de mutations.mjs (7c16f88)
- Merge pull request #264 from groufy/refactor/issue-250 (ca4917f)
- Merge pull request #262 from groufy/refactor/issue-251 (2b75d85)
- Merge pull request #258 from groufy/refactor/issue-252 (d87a49d)
- Merge pull request #261 from groufy/refactor/issue-254 (680506d)
- Merge pull request #235 from groufy/refactor/issue-233 (97661d1)
- Merge pull request #239 from groufy/refactor/issue-229 (18b39ec)
- Merge pull request #237 from groufy/refactor/issue-226 (e75f83e)
- Merge pull request #234 from groufy/refactor/issue-232 (751be8c)
- Merge pull request #218 from groufy/refactor/issue-202 (e0d7239)
- Merge pull request #216 from groufy/refactor/issue-205 (e91d496)
- Merge pull request #217 from groufy/refactor/issue-203 (5d43173)
- Merge pull request #215 from groufy/refactor/issue-207 (bffaeed)
- Merge pull request #212 from groufy/refactor/issue-206 (5b52445)
- Merge pull request #209 from groufy/refactor/issue-208 (7ea2cbe)
- Merge pull request #197 from groufy/refactor/issue-195 (e3ff4f6)
- Merge pull request #194 from groufy/refactor/issue-170 (3be95b3)
- Merge pull request #190 from groufy/refactor/issue-169 (d794a6c)
- Merge pull request #191 from groufy/refactor/issue-175 (5ff510c)
- Merge pull request #189 from groufy/refactor/issue-173 (82eaaa8)
- Merge pull request #186 from groufy/refactor/issue-178 (6899226)
- Merge pull request #185 from groufy/refactor/issue-176 (7d205ce)
- Merge pull request #168 from groufy/feat/github-sync-pr-metadata (98adb6b)
- Merge pull request #157 from groufy/agent/issues-system (22812d3)
- Merge pull request #153 from groufy:chore/specs-backlog (a9b5c21)
- **senescal**: suite node:test (zero deps) — engine + contrato + config (48e316a)
- Beds24 + pagamentos + admin: specs, BookingEngine, CI/pnpm e reorg de docs (#100) (51ec757)
- Feat/beds24 payments admin specs (#99) (c0ffbb7)
- adicionar testes de integração e benchmarks de performance (4d58c2d)
- v1.0.0 - Prisma for Claude Code VSCode Extension (41195c4)
