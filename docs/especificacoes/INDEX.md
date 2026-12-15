# PRDs — Índice de `docs/especificacoes/`

Reconciliado em **2026-12-14** contra três fontes: frontmatter/TL;DR de cada `status.md`, código em
`origin/master` e estado dos milestones/issues no GitHub. Antes da reconciliação o painel
(`senescal docs check prds`) mostrava 0 shipped e vários status divergentes do código mergeado;
o detalhe do que mudou em cada PRD está no bloco "Reconciliado em 2026-12-14" do seu `status.md`.

Contagens de tasks = checkboxes `[x]` / total do `tasks.md` (inclui itens de pré-requisito onde existirem).

## Shipped (2)

| PRD | Milestone/issue | Tasks | Próximo passo |
|---|---|---|---|
| [agent-radar-worktree-visibility](agent-radar-worktree-visibility/status.md) | — (entregue na branch `worktree-caso7-radar-worktree`) | 21/28 | nenhum — encerrado |
| [sync-fluxo-fixes](sync-fluxo-fixes/status.md) | milestone #18 (`sync-fluxo-fixes/f1`) fechado 11/11 | 19/33 | FASES 2–3 (TG-10..TG-19) são backlog pós-f1: exigem novo milestone |

## In-progress (5)

| PRD | Milestone/issue | Tasks | Próximo passo |
|---|---|---|---|
| [context-layer](context-layer/status.md) | milestone #9 (Fase 3) | 27/44 | fila #55–#58; TG-11 (#56) ainda não está no repo |
| [docs-workflow](docs-workflow/status.md) | issue #85, milestone `docs-workflow/f1` | 6/49 | decidir o destino da TG-11 (`docs-audit` desativado); depois TG-12 |
| [personas-registry](personas-registry/status.md) | — (sem milestone próprio; #17 foi a fundação f1) | 6/30 | TG-03..TG-08; TG-04 (override `agents.roles`) pendente |
| [registry-phases](registry-phases/status.md) | issue #436 (sem milestone) | 13/70 | concluir Fase 2/3 (migração + módulos `registry-*`); Fase 4 entregue |
| [workflows-v2](workflows-v2/status.md) | milestone #29 ativo (26/28) | 33/40 | completar o playbook da #359 (F5 cleanup) e fechar o guarda-chuva #348 |

## Draft (2)

| PRD | Milestone/issue | Tasks | Próximo passo |
|---|---|---|---|
| [claude-router](claude-router/status.md) | issue 409, milestone #28 `providers/f1` (18/19) | 2/59 | confirmar o destino das sub-issues #411..#425 antes da TG-00 |
| [json-to-text-output](json-to-text-output/status.md) | — | 1/48 | revisão do PRD; implementar a TG-01 (`_engine/render.mjs`) |

## Not-started (1)

| PRD | Milestone/issue | Tasks | Próximo passo |
|---|---|---|---|
| [view-layer](view-layer/status.md) | milestone #6 `view-layer/f1` (0/9) | 0/28 | TG-01 — camada de tom semântico (VIEW-001) |

## Como manter este índice

- Ao mudar o `status:` de um PRD, atualize a linha dele aqui (grupo, tasks, próximo passo).
- Confira com `senescal docs check prds` — ele lê o frontmatter de cada `status.md` e deve bater com esta tabela.
- PRDs shipped permanecem em `docs/especificacoes/` (a raiz é fixa na config de specs); o encerramento é pelo `status: shipped` no frontmatter, não por mover pastas.
