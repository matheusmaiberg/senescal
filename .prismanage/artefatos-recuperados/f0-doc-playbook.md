> **Playbook de implementação**

## Objetivo

Documentar a conclusão da F0 (mapeamento de migração) no doc de arquitetura do milestone #29. O documento `docs/milestones/workflows-v2-migration-map.md` já existe (842 linhas) — esta issue cria um **resumo executivo** em `docs/especificacoes/workflows-v2/arquitetura.md` apontando para ele.

## Estado atual

- F0 (#349) mergeada: `docs/milestones/workflows-v2-migration-map.md` criado (commit 7bdcdd2 + f9da68c)
- Documento contém: inventário de 14 instructions, 8 schemas, 5 workflows, 6 agents; plano de migração com 28+ linhas de tabela; ordem de execução F1-F5
- Milestone #29 tem 11 issues restantes (F0-doc, F1, F1-doc, F2, F2-doc, F3, F3-doc, F4, F4-doc, F5, F5-doc)

## Especificação

Criar `docs/especificacoes/workflows-v2/arquitetura.md` com:

### Seção 1: Visão geral

- Objetivo do milestone #29 (workflows determinísticos com personas + instructions + schemas centralizados)
- Link para o mapeamento completo: `docs/milestones/workflows-v2-migration-map.md`
- Estado atual: F0 concluída (mapeamento), F1-F5 pendentes

### Seção 2: Arquitetura target

- **Instructions:** `.claude/instructions/` organizadas por ação (implement/, review/, plan/, create/, fix/) — F2 (#353)
- **Schemas:** `.claude/workflows/lib/schemas.mjs` como fonte única — F1 (#351)
- **Personas:** `.claude/personas/` com extends (_base + concretas) — F3 (#355)
- **Workflows:** atômicos por ação + recipes compostos — F4 (#357)
- **Cleanup:** remover duplicados + validar cross-repo — F5 (#359)

### Seção 3: Ordem de execução

Tabela com as 11 issues do milestone:
| Issue | Fase | Título | Depende de |
|---|---|---|---|
| #350 | F0-doc | Documentar mapeamento | — |
| #351 | F1 | Migrar workflows pra lib | #350 |
| #352 | F1-doc | Documentar migração | #351 |
| #353 | F2 | Reorganizar instructions | #351 |
| #354 | F2-doc | Documentar reorganização | #353 |
| #355 | F3 | Personas com extends | #353 |
| #356 | F3-doc | Documentar personas | #355 |
| #357 | F4 | Recipes (workflows compostos) | #355 |
| #358 | F4-doc | Documentar recipes | #357 |
| #359 | F5 | Cleanup final | #357 |
| #360 | F5-doc | Documentar cleanup | #359 |

### Seção 4: Referências

- Mapeamento completo: `docs/milestones/workflows-v2-migration-map.md`
- Milestone: #29 workflows-deterministicos-v2
- Umbrella: #348

## Arquivos

**Criar:**
- `docs/especificacoes/workflows-v2/arquitetura.md`

**NÃO tocar:**
- `docs/milestones/workflows-v2-migration-map.md` (já completo)
- Nenhum arquivo de código

## Critérios de aceite

```gates
test -f docs/especificacoes/workflows-v2/arquitetura.md
grep -q "## Seção 1: Visão geral" docs/especificacoes/workflows-v2/arquitetura.md
grep -q "## Seção 2: Arquitetura target" docs/especificacoes/workflows-v2/arquitetura.md
grep -q "## Seção 3: Ordem de execução" docs/especificacoes/workflows-v2/arquitetura.md
grep -q "docs/milestones/workflows-v2-migration-map.md" docs/especificacoes/workflows-v2/arquitetura.md
grep -c "^|" docs/especificacoes/workflows-v2/arquitetura.md  # deve ser >= 11
! grep -qE "TODO|TBD|XXX" docs/especificacoes/workflows-v2/arquitetura.md
```

## Perguntas bloqueantes

1. **Path do doc:** `docs/especificacoes/workflows-v2/arquitetura.md` está correto?
   - **Default:** sim (convenção do repo)
   - **Se ambíguo:** PARE e comente na issue

## Dependências

- **Depende de:** #349 (F0 — concluída)
- **Bloqueia:** #351 (F1)

## Milestone

#29 — workflows-deterministicos-v2
