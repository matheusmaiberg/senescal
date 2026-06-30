---
feature: ""          # slug da feature
type: status
title: ""            # ex.: "Beds24 — Status"
status: not-started  # not-started | in-progress | blocked | shipped
owner: ""            # quem decide o que está bloqueado por decisão de negócio
updated: ""          # YYYY-MM-DD
branch: ""           # branch de trabalho
prefix: ""           # prefixo EARS
depends_on: []       # ex.: ["[[channel-manager]]"]
required_by: []      # quem espera por esta feature
tags: [spec, status]
---

# <Nome da Feature> — STATUS (estado vivo)

> **Template.** Arquivo que um agente lê **PRIMEIRO** para saber **onde as coisas estão**
> sem reconstruir do `git log`. **Atualize a cada wave/commit.**
> `status`/`owner`/`branch`/dependências vivem no frontmatter. Apague esta citação ao preencher.

## TL;DR
<!-- 2-4 frases: o que está pronto, o que falta, o maior bloqueador. -->

## Feito ✅
- [x] <item> — `<hash>` (`<conventional commit>`)

## Em progresso 🔄
- [~] <item> — <quem/qual wave> · <próximo passo imediato>

## Falta ⏳
- [ ] <item> — <TG do tasks.md> · <additivo | afeta prod | bloqueado>

## Bloqueado 🚫
- 🚫 <item> — bloqueado por <decisão D-NN | token | dependência>

## Dependências
- **Depende de (upstream):** <feature/TG que precisa estar pronta antes>
- **É dependência de (downstream):** <quem espera por esta feature>

## Como retomar (próximo passo concreto)
<!-- Instrução literal para o próximo agente. -->

## Verificação
<!-- Estado dos testes/build. Ex.: "tsc -b limpo · suíte de testes verde". -->
