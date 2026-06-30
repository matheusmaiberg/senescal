---
feature: "{feature}"
type: ears
title: "{title} — EARS"
updated: "{updated}" # YYYY-MM-DD (última edição)
created: "{created}" # YYYY-MM-DD (não muda)
prefix: "{prefix}"   # prefixo dos requisitos, ex.: BE | PAY | ADM
aliases: ["{feature}-ears"]
cssclasses: [spec, spec-ears]
tags: [spec, requirements]
---

# EARS — {title}

> **Template.** EARS = requisitos **numerados e testáveis**, derivados do [prd.md](prd.md).
> Cada requisito vira (idealmente) um teste. O `prefix` vive no frontmatter.
> Apague esta citação ao preencher.

## Convenções

| Tipo EARS | Template |
|---|---|
| Ubíquo | "O sistema deve `<resposta>`" |
| Evento | "QUANDO `<gatilho>`, o sistema deve `<resposta>`" |
| Estado | "ENQUANTO `<estado>`, o sistema deve `<resposta>`" |
| Indesejado | "SE `<condição>`, o sistema deve `<resposta>`" |
| Opcional | "ONDE `<feature incluída>`, o sistema deve `<resposta>`" |

---

## 1. <Domínio>
<!-- Agrupar por domínio. Um requisito por linha, atômico e verificável. -->

**<PREFIX>-001** — <requisito no template EARS>

**<PREFIX>-002** — <...>

---

## Rastreabilidade

| Requisito | Domínio | Arquivo(s) afetado(s) |
|---|---|---|
| <PREFIX>-001..00N | <domínio> | `<caminho>` |
