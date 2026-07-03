# Specs-as-Milestones — eliminar docs, GitHub como fonte única

> Status: experimento ativo (piloto: `pms-ota/f1` no pernoyt.com.br)
> Inspiração: BMAD-METHOD (agentes especializados gerando PRD/architecture/stories) —
> a diferença: aqui os artefatos viram **objetos nativos do GitHub** validados por
> **funções .mjs determinísticas** (zero IA nos checks), não arquivos md soltos.

## 1. O que existe hoje (parseado do pernoyt)

`docs/especificacoes/<feature>/` (scaffold de `docs make spec`):

| Arquivo | Conteúdo | Duplica o quê |
|---|---|---|
| `prd.md` | objetivo, escopo, fases | descrição do milestone |
| `ears.md` | requisitos `<PREFIX>-NNN` ("O sistema deve…", "QUANDO…", "SE…") | critérios de aceite das issues |
| `tasks.md` | TG-XX com checkboxes, arquivos, rastreabilidade TG→EARS | **as issues inteiras** |
| `status.md` | feito/em progresso/falta/bloqueado | milestone %, board, PRs — 100% derivável |
| `context.md` | estado do código relevante | seção "Estado atual (já parseado)" das issues-playbook |
| `tests.md` | matriz de testes | critérios de aceite verificáveis das issues |
| `decisions.md` | decisões com porquê | (nada — é o único com valor permanente próprio) |
| `runbook.md` | deploy/secrets/cron | (operacional — não pertence a issue) |

## 2. O que pode ser eliminado JÁ

| Artefato | Substituto no GitHub | Como |
|---|---|---|
| `tasks.md` | sub-issues playbook | provado no piloto: issues #15–#19 do pernoyt contêm TG-03/04a-d completos (DDL literal, arquivos, critérios) |
| `status.md` | `github check plan` / milestone % | é query, não documento; manter à mão é drift garantido |
| `context.md` | seção "Estado atual (já parseado)" de cada issue | o spec-planner (fable) parseia o código NA HORA — sempre fresco |
| `tests.md` | "Critérios de aceite" das issues | comandos verificáveis (`tsc --noEmit`, `vitest`, `prisma validate`) |
| `prd.md` + `ears.md` | **descrição do milestone** | objetivo + EARS da fase na descrição; IDs `<PREFIX>-NNN` continuam sendo o vocabulário de rastreabilidade |

**Permanecem em docs/:** `decisions.md` (decisões cross-fase com porquê — histórico que sobrevive a milestones fechados) e `runbook.md` (operacional). `docs/arquitetura/**` permanece (transversal, não é spec de feature).

## 3. Convenção de nomenclatura de milestone (resolve a falta de padrão)

```
<feature>/f<N> — <título curto>     # uma fase de uma spec  → pms-ota/f1 — Booking engine direto + ledger
<feature> — <título>                # spec de fase única    → portal-integration — vemprailhadomel.com.br
```

O prefixo `<feature>` é o slug da spec. O mapeamento spec↔milestone vira `title.split('/')[0]` — determinístico, sem heurística de frontmatter.

## 4. Integração determinística no prismanage (funções .mjs puras, zero IA)

Novos plugins (todos parse determinístico de markdown/frontmatter — headings, IDs EARS por regex `\b[A-Z]{2,5}-\d{3}\b`, checkboxes):

| Plugin | Função |
|---|---|
| `github make milestone-from-spec <feature> --fase N` | gera título convencionado + descrição (objetivo do prd, EARS da fase, DoD) parseando a spec — determinístico e idempotente |
| `github check ears` | rastreabilidade: toda sub-issue do milestone referencia EARS IDs existentes; todo EARS ID da fase coberto por ≥1 issue aberta/fechada. Falha = lista exata dos gaps |
| `github check milestone-convention` | valida `<feature>/f<N> — …` contra os slugs de `docs/especificacoes/` (e, no futuro, contra a lista de features do config) |
| `docs make spec --target milestone` | modo experimento: escreve o núcleo direto na descrição do milestone em vez de docs/ |
| `github check playbook <issue>` | valida o formato playbook (seções obrigatórias: Estado atual / Especificação / Arquivos / Critérios de aceite / Perguntas bloqueantes) antes de liberar para o implementador |

Pipeline completo (política de modelos fixa):

```
spec-planner (fable)  →  milestone (<feature>/f<N>, descrição = prd+ears)
                      →  issues-playbook (make issue --milestone N + sync subtasks --link)
github check playbook →  gate determinístico: issue está executável?
github-implementor (sonnet) → código; PARA em ambiguidade
gates .mjs            →  tsc --noEmit · testes · prisma validate
pr-reviewer (opus)    →  verdict; 2 ciclos de fix; 3ª falha → spec-planner
github check ears     →  gate de fechamento do milestone: todos os requisitos cobertos?
```

## 5. Comparação com BMAD

| BMAD | prismanage |
|---|---|
| Agentes Analyst/PM/Architect/SM/Dev/QA | spec-planner (fable) / github-implementor (sonnet) / pr-reviewer (opus) — política de modelos FIXA por custo |
| PRD/architecture/stories como arquivos md | milestone (fase) / issue-playbook (story) / sub-issue (task) — objetos GitHub nativos, com estado real (aberto/fechado/PR) |
| Story files carregam contexto p/ o dev agent | issue body carrega "Estado atual (já parseado)" + especificação literal |
| Checklists executados por agentes | checks `.mjs` determinísticos (ears, playbook, convention) — IA não valida, IA produz |
| sharding de docs p/ caber no contexto | issue = shard natural; milestone description = shard da fase |

## 6. Roadmap de migração

1. **Agora (piloto):** `pms-ota/f1` renomeado p/ convenção; descrição do milestone gerada da spec; issues #15–#19 já são a fonte de tasks. `tasks.md` da fase 1 ganha nota "fonte: issues do milestone".
2. **Fase seguinte:** implementar `milestone-from-spec` + `check ears` + `check playbook` no CLI; próxima spec nova nasce SEM `tasks.md`/`status.md`/`context.md`/`tests.md`.
3. **Fim de ano:** `docs/especificacoes/<feature>/` reduzido a `decisions.md` (+ `runbook.md` quando houver deploy). Specs vivem em milestones; `docs check prds` vira `github check specs`.
