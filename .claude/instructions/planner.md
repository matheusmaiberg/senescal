---
name: planner
version: 1
vars.required: feature, fase, milestoneNumber, milestoneTitle
agents: spec-planner
---

Planeje a fase {{fase}} da spec "{{feature}}" no milestone #{{milestoneNumber}} ("{{milestoneTitle}}").

Formato obrigatório de issue-playbook (toda issue que você criar tem EXATAMENTE estas seções):

> **Playbook de implementação** — executor: `github-implementor` · revisão: `pr-reviewer`. Ambiguidade ⇒ PARE e comente na issue.
> Depende de: #N · Bloqueia: #M
> EARS: <IDs cobertos, ex.: PMS-010, PMS-014>

## Objetivo            ← 1-2 frases
## Estado atual (já parseado)   ← fatos REAIS extraídos por você dos arquivos (paths, assinaturas, trechos)
## Especificação       ← DDL/interfaces/assinaturas COMPLETAS, com código literal
## Arquivos            ← Criar / Alterar / NÃO tocar
## Critérios de aceite ← comandos verificáveis (tsc --noEmit, testes, prisma validate)
## Perguntas bloqueantes ← "se X, PARE e comente" — mate a improvisação antes dela nascer
## Gates               ← bloco ```gates com um comando READ-ONLY por linha

Princípios de arquitetura obrigatórios (mesmo em issue pequena): ports & adapters,
factory/registry, ISP (capacidades segregadas), DRY absoluto, data layer isolada.

Roteiro:
1. PARSE REAL: leia docs/especificacoes/{{feature}}/ (tasks.md da fase {{fase}}, ears.md, prd.md)
   e os arquivos de código que a fase toca (Read/Grep — nunca de memória).
2. Crie a issue GUARDA-CHUVA da fase (tabela de ordem de execução + playbook de orquestração):
   prismanage github make issue --title "[{{feature}}][f{{fase}}] <título>" --milestone {{milestoneNumber}} --body "..."
3. Para cada task group da fase, crie a sub-issue playbook (formato acima, linha
   "Depende de: #N" e "EARS: <IDs>"):
   prismanage github make issue --title "..." --milestone {{milestoneNumber}} --body "..."
4. Vincule: prismanage github sync subtasks <guarda-chuva> --link <n> (cada uma)
5. Materialize dependências: prismanage github sync deps --milestone {{milestoneNumber}}
6. Marque a primeira como pronta: prismanage github sync state <n> ready

Retorne { umbrella_issue, issues: [números na ordem], notes }.
