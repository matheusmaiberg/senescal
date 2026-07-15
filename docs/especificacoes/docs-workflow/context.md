---
feature: "docs-workflow"
type: context
title: "Docs Workflow — Contexto"
updated: "2026-07-15"
created: "2026-07-15"
aliases: ["docs-workflow-context"]
cssclasses: [spec, spec-context]
tags: [spec, context]
---

# Docs Workflow — Contexto para o agente (onboarding)

> **Template.** O que um agente (ou subagente de workflow) precisa saber **antes de tocar o código** —
> para ramar rápido e não violar convenção. Isto encolhe os prompts: aponte para este arquivo
> em vez de repetir tudo. Apague esta citação ao preencher.

## Leia primeiro (na ordem)

1. [prd.md](prd.md) — o quê e por quê do workflow.
2. [ears.md](ears.md) — requisitos numerados e testáveis.
3. [tasks.md](tasks.md) — ordem de implementação por TG.
4. `packages/cli/src/_engine/runner.mjs` — como plugins são executados e como `severity` vira `status`.
5. `packages/cli/src/lib/specs.mjs` — funções utilitárias de specs.

## Padrão a espelhar

- Plugins de `docs` seguem o contrato `export default { name, description, severity, when, run(ctx) }`.
- Hooks chamam plugins via CLI e acumulam falhas — não duplicam lógica.
- Comandos `sync` validam pré-condições antes de mutar estado remoto.

## Glossário do domínio

- **Spec** — pasta `docs/especificacoes/<feature>/` com núcleo (`prd.md`, `ears.md`, `tasks.md`, `tests.md`, `status.md`, `decisions.md`, `context.md`).
- **TG** — grupo de tarefa em `tasks.md`, mapeado a requisitos EARS.
- **Frontmatter** — metadados YAML no início dos `.md`.
- **Wikilink** — link `[[feature]]` usado pelo Obsidian; aqui é view, não fonte de verdade.

## Invariantes inquebráveis

- O bloco `specs` de `.prismanage/config.json` é a fonte única de root/anchor/required_files/status_enum/stale_days.
- Nenhum plugin de docs deve conhecer detalhes de worktrees ou sessões de agente.
- Checks de merge não devem depender de ambiente local da worktree quando CI equivalente existe.

## Do / Don't

- ✅ Centralizar parser de frontmatter em `lib/frontmatter.mjs`.
- ✅ Adicionar testes para cada requisito `DOC-NNN`.
- ✅ Manter GitHub Project como opcional; degradar graciosamente.
- ❌ Colocar regex de parsing/validação em hooks.
- ❌ Usar wikilinks como única fonte de dependências entre specs.
- ❌ Criar spec automaticamente sem `--feature` explícito ou sem validar duplicatas.

## Comandos úteis

```bash
# Rodar checks de docs localmente
node packages/cli/bin/prismanage.mjs docs check conventions
node packages/cli/bin/prismanage.mjs docs check prds

# Criar spec (usar binário local, não global)
node packages/cli/bin/prismanage.mjs docs make spec <feature> --owner "..." --prefix ... --branch agent/<feature>

# Criar issues a partir da spec
node packages/cli/bin/prismanage.mjs github make issues-from-spec <feature>
```

## Links externos

- Documentação dos hooks do prismanage: `packages/cli/hooks/README.md` (se existir).

## Fonte de verdade

Quando doc e código divergirem, o código é a fonte de verdade — mas o objetivo deste workflow é reduzir drift ao ponto de a spec refletir o código em tempo real.
