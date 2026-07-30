# model-pin — Pin de modelo por papel, opt-in via config

> **Milestone doc** — fonte de verdade da fase (spec de fase única, convenção
> `<feature> — <título>`). Feature: `model-pin` · Prefixo EARS: `MP` · Papéis: orquestrador
> escreve o playbook direto → `github-implementor` implementa → `pr-reviewer` revisa.

## Origem e prior art (leitura obrigatória antes de implementar)

Este NÃO é um mecanismo novo do zero — fecha um gap de wiring numa infraestrutura que **já
existe e já é documentada como "honrada"**, mas nunca chega a produzir efeito físico:

- `packages/cli/docs/providers.md` (seção "Gate do Modo A", linhas 163-169) já declara:
  *"`personas.<role>.model` **é** honrado"* — só que "honrado" hoje significa apenas que
  `resolveRoleModel()` (`lib/models.mjs:49-77`) CALCULA o valor certo para inspeção
  (`agent check providers`); **nenhum código escreve esse valor em lugar nenhum executável**.
  Nenhum `.claude/agents/*.md` instalado tem uma linha `model:` no frontmatter hoje (`grep -n
  "^model:" .claude/agents/*.md` não casa nada) — logo o Claude Code sempre usa
  `CLAUDE_CODE_SUBAGENT_MODEL=inherit` puro para todo subagente, independente do que
  `agents.personas.<role>.model` diga.
- O comentário-fonte de `lib/models.mjs:1-16` já deixa claro que o resolver foi desenhado
  para alimentar justamente essa estampagem: *"cada subagente resolve o próprio `model:` do
  frontmatter via DEFAULT_*_MODEL"* — a peça que falta é ALGUÉM escrever esse `model:` no
  arquivo instalado.
- O PRECEDENTE EXATO de como fazer isso já existe: `AP-002`/TG-04 de `agent-pipeline/f1`
  (issue #134, fechada) ensinou o instalador a estampar `color` no frontmatter a partir do
  roster (`setup/run/claude.mjs:88-102,232-246`), incluindo relatório de divergência
  (`colorDrift`, AP-008). Este milestone faz o MESMO, para `model`, a partir de
  `agents.personas.<role>.model` — mesmo arquivo, mesmo padrão, sem inventar mecanismo novo.
- `docs/especificacoes/personas-registry/decisions.md` D-04 exige que `kind:'llm'` tenha
  `model` presente no `RoleSpec` — isso já é true pra todos os papéis hoje (`null` = sem
  pin). Este milestone não mexe no `RoleSpec`; mexe em COMO `agents.personas.<role>.model`
  (config, camada 3) se propaga pro artefato físico (frontmatter `.md`).

## Objetivo

Fechar o loop do "Modo A" do multi-provider (Fase 1, já implementada): quando um projeto
configura `agents.personas.<role>.model` (schema JÁ existente e validado por
`schema.mjs`/`personas-e-versionamento.md`), `setup run claude` estampa literalmente
`model: <valor>` no frontmatter do agent `.md` correspondente — sem isso, o campo é
inspecionável mas nunca produz efeito real no Claude Code. **Default (nada configurado) =
comportamento atual, byte-idêntico: nenhuma linha `model:`, todo subagente herda o modelo da
sessão.**

## Requisitos EARS

- **MP-001** — QUANDO `agents.personas.<role>.model` NÃO está definido para um papel, o
  sistema deve manter o comportamento atual: nenhuma linha `model:` no frontmatter instalado
  (equivalente a `inherit`). Backward-compat total — nenhum `.md` já instalado muda sem
  config explícita.
- **MP-002** — QUANDO `agents.personas.<role>.model` está definido E o papel tem
  `claudeAgent` mapeado (`kind: 'llm'`), `setup run claude` deve estampar `model:
  <valor>` no frontmatter do `.md` correspondente (casamento por `claudeAgent`, mesmo
  mecanismo de `rosterColorFor`).
- **MP-003** — QUANDO um `.md` instalado JÁ TEM uma linha `model:` estampada por este
  mecanismo e a config deixa de declarar `model` para aquele papel (removida/setada pra
  `null`), a próxima execução de `setup run claude --overwrite` deve REMOVER a linha —
  nunca deixar um pin stale de uma config anterior.
- **MP-004** — `setup run claude` deve reportar divergência de `model` instalado × config
  esperado (mesmo SEM `--overwrite`, mesmo padrão de `stale`/`colorDrift` já existente para
  versão/cor — AP-008 de `agent-pipeline/f1`).
- **MP-005** — O sistema NUNCA estampa `model:` para papéis sem `claudeAgent` (`kind`
  `gate`/`human`) — não faz sentido nem é tentado.
- **MP-006** — A documentação (`providers.md` seção "Gate do Modo A") deve deixar de dizer
  que o pin é só "honrado" para inspeção — deve descrever o efeito físico real (estampagem
  de frontmatter via `setup run claude`).

## Sub-issues (ordem de execução)

| # | Task group | Depende de | EARS |
|---|---|---|---|
| **TG-01** | Estampagem/remoção de `model:` no frontmatter (`setup/run/claude.mjs`) + relatório de divergência | — | MP-001..MP-005 |
| **TG-02** | Docs (`providers.md`, `personas-e-versionamento.md`) + CHANGELOG | TG-01 | MP-006 |

## Definition of Done

- [ ] Sem config, `.claude/agents/*.md` gerado é byte-idêntico ao de hoje (nenhuma linha
      `model:`). → MP-001
- [ ] Com `agents.personas.implementor.model: "claude-opus-4-5-..."` (exemplo), `setup run
      claude --overwrite` estampa `model: claude-opus-4-5-...` no
      `.claude/agents/github-implementor.md`. → MP-002
- [ ] Remover a config e rodar `--overwrite` de novo apaga a linha. → MP-003
- [ ] `setup run claude` (mesmo sem `--overwrite`) lista divergência de `model`. → MP-004
- [ ] `quality-gate`/`humano` nunca ganham `model:`. → MP-005
- [ ] Docs corrigidas. → MP-006
- [ ] Gates verdes: `cd packages/cli && node --test`.
