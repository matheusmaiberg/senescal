---
feature: "{feature}"
type: status
title: "{title} — Status"
status: not-started  # draft | not-started | in-progress | blocked | shipped | done
owner: "{owner}"     # quem decide o que está bloqueado por decisão de negócio
updated: "{updated}" # YYYY-MM-DD (última edição)
created: "{created}" # YYYY-MM-DD (não muda)
branch: "{branch}"   # branch de trabalho
prefix: "{prefix}"   # prefixo EARS
issue: ""            # número da issue pai no GitHub (preenchido por issues-from-spec)
milestone: ""        # título do milestone ativo (preenchido por issues-from-spec)
depends_on: []       # wikilinks BASENAME: ["[[payments-production]]"] — NÃO use "[[.../status]]" (não resolve). Alimenta o graph.
required_by: []      # idem — quem espera por esta feature
aliases: ["{feature}-status"]
cssclasses: [spec, spec-status]
tags: [spec, status]
---

# {title} — STATUS (estado vivo)

> **Template.** Arquivo que um agente lê **PRIMEIRO** para saber **onde as coisas estão**
> sem reconstruir do `git log`. **Atualize a cada wave/commit.** Modelo: `prerender/STATUS.md`.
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
<!-- Narrativa humana; o frontmatter depends_on/required_by alimenta o graph do Obsidian. -->
- **Depende de (upstream):** <feature/TG que precisa estar pronta antes>
- **É dependência de (downstream):** <quem espera por esta feature>

## Como retomar (próximo passo concreto)
<!-- Instrução literal para o próximo agente. -->

## Verificação
<!-- Estado dos testes/build. Ex.: "tsc -b limpo · 109 testes verdes". -->
