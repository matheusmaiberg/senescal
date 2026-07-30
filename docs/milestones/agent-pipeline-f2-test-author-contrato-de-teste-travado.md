# agent-pipeline/f2 — Agente test-author (TDD) + contrato de teste travado

> **Milestone doc** — fonte de verdade da fase. Descrição executável: objetivo, EARS,
> sub-issues com ordem/dependências e Definition of Done. Convenção: `<feature>/f<N> — <título>`.
> Feature: `agent-pipeline` (continuação de f1, #15, fechado 13/13) · Prefixo EARS: `AP`
> (continua a numeração de f1 + personas-registry: AP-001..019 já usados; esta fase usa
> **AP-020..026**) · Papéis: orquestrador escreve o playbook direto (sem spec-planner —
> decisão D-07 do projeto) → `github-implementor` implementa → `pr-reviewer` revisa.

## Origem e prior art (leitura obrigatória antes de implementar)

Esta fase **não nasce do zero**: `test-author` já é um papel **reservado** no registro
unificado desde a spec `personas-registry` (f1, #17, fechada 100%):

- `packages/cli/src/lib/roles.mjs:54-59` — `DEFAULT_ROLE_SPECS['test-author']` já existe
  (`color:'orange'`, `claudeAgent:'test-author'`, `kind:'llm'`), com o comentário explícito
  "model ausente: papel nunca existiu em ACTORS" — ausência **deliberada**, não bug.
- `.prismanage/agents.json` já tem a persona **Caio Fontes** para `test-author` (nome, título
  "Testes (Dev)", voz, email) — migrado de `config.json` pelo commit `f8fa565` (agent-comms/f1).
- `docs/milestones/agent-pipeline-f1-identidade-nomeada-e-fonte-unica.md` (linha 82, tabela
  "Roadmap das fases seguintes") já descreve literalmente o escopo desta fase: *"agente
  `test-author` (Caio) + entrada `test-author: sonnet` em `actors`; `check red`; **teste como
  contrato travado** (implementor não edita testes; `git diff T..HEAD` vazio)"*.
- `docs/especificacoes/personas-registry/decisions.md` (D-04) formaliza que `kind:'llm'`
  **exige** `claudeAgent` + `model` — hoje violado para `test-author` (só tem os 2 primeiros)
  porque o campo nunca foi wireado. Esta fase fecha essa dívida.
- `packages/cli/src/lib/schema.mjs:78,84-86` (`ROLE_SPEC_DESCRIPTOR`) já declara esse
  invariante — `validateRoleSpec` existe mas **não é chamada em lugar nenhum de `src/`** hoje
  (confirmado por grep); não quebra nada adicionar `model` a `test-author`.

**Esta fase ATIVA o que já estava reservado.** Não invente um papel novo do zero — jogue fora
qualquer nome/cor/registro alternativo: use `test-author` / Caio Fontes / laranja, que já são
a decisão registrada do próprio repositório.

## Objetivo

Ativar o papel `test-author` como um subagente Claude Code REAL, com uma responsabilidade
única (TDD): escrever o(s) teste(s) que falha(m) **antes** do `github-implementor` codar,
travar esses arquivos de teste como contrato (o implementor não pode editá-los depois), e
prover um gate determinístico que confirma essa trava. Fortalece o princípio já documentado
no orquestrador ("Reporte de agente é narrativa; gate é fato"): o critério de aceite deixa de
ser autodeclarado e vira um teste real, versionado, que roda antes e depois da implementação.

**Fora de escopo desta fase** (fica para f3/f4 do roadmap original): o nó determinístico
`quality-gate`, paralelismo de ondas, autoria git por persona nos commits do workflow.

## Requisitos EARS

- **AP-020** — O sistema deve declarar `model: null` no `RoleSpec` de `test-author`
  (`lib/roles.mjs`), satisfazendo o invariante de `kind:'llm'` (D-04) e tornando o papel
  visível em `ACTORS` (via projeção já existente em `github/lib/actors.mjs`) sem reintroduzir
  nenhum pin de modelo literal (mantém o invariante pós-#182: "nenhum papel pina modelo").
- **AP-021** — O sistema deve prover um agent Claude Code `test-author` (`.claude/agents/
  test-author.md` + template em `packages/cli/templates/claude/agents/test-author.md`) cujo
  ÚNICO mandato é escrever teste(s) que falhem antes de qualquer implementação, e commitar
  SOMENTE arquivos de teste (nunca código de produção).
- **AP-022** — QUANDO uma issue-playbook declarar explicitamente uma seção `## TDD` (marcador
  opt-in — ver "Perguntas bloqueantes" da TG-03), o orquestrador deve invocar `test-author`
  ANTES de `github-implementor`, na mesma branch, registrando o commit do teste via
  `prismanage github sync journal <N> --stage testing --text "test-lock: <sha>" --actor
  test-author`. Issues SEM a seção `## TDD` seguem o fluxo atual de 3 papéis, sem nenhuma
  mudança de comportamento (backward-compat total).
- **AP-023** — O sistema deve prover um comando read-only `prismanage github check test-lock
  <issue>` que: (a) localiza o marcador `test-lock: <sha>` mais recente no diário da issue
  (comentários postados por `sync journal`); (b) roda `git diff <sha>..HEAD --name-only` no
  repositório; (c) FALHA (`ok:false`, severidade `error`) se algum arquivo do diff casar um
  glob de teste (`**/*.test.mjs`, `**/*.test.ts`, `**/__tests__/**`) — sinal de que o
  implementor editou o contrato travado; (d) passa (`ok:true`) caso contrário, incluindo
  quando não há marcador (issue sem TDD — no-op).
- **AP-024** — SE o `test-lock` acusar violação, ENTÃO o `pr-reviewer` deve tratar isso como
  `error` bloqueante (mesma severidade de bug de lógica) — o teste editado pelo implementor
  não prova mais nada.
- **AP-025** — O sistema deve expor `test-author` em `agent check persona`/`agent check
  roster`/`agent check providers` com o mesmo comportamento dos outros papéis `llm` (persona
  leve por padrão, sem exigir conta GitHub própria).
- **AP-026** — A documentação de papéis (`.claude/agents/prismanage-orchestrator.md`, skill
  espelho `.claude/skills/prismanage-orchestrator.md`, `packages/cli/docs/
  personas-e-versionamento.md`) deve descrever a fase `test-author` como um **4º papel
  opcional** no ciclo, preservando a política fixa existente (spec-planner escala →
  implementor implementa → pr-reviewer revisa) como default quando `## TDD` não está presente.

## Sub-issues (ordem de execução)

| # | Task group | Depende de | EARS | Arquivos |
|---|---|---|---|---|
| **TG-01** | `roles.mjs`: `model: null` em `test-author` + agent `.md` (template + instalado) | — | AP-020, AP-021, AP-025 | `packages/cli/src/lib/roles.mjs`, `packages/cli/test/roles.test.mjs`, `packages/cli/templates/claude/agents/test-author.md` *(criar)*, `.claude/agents/test-author.md` *(criar, via `setup run claude`)* |
| **TG-02** | `github check test-lock <issue>` — gate determinístico do contrato travado | TG-01 | AP-023, AP-024 | criar `packages/cli/src/github/check/test-lock.mjs`; teste `packages/cli/test/github-check-test-lock.test.mjs` |
| **TG-03** | Wiring no orquestrador (fase `Test` opt-in) + docs de papéis | TG-01, TG-02 | AP-022, AP-026 | `.claude/agents/prismanage-orchestrator.md`, `.claude/skills/prismanage-orchestrator.md`, `packages/cli/docs/personas-e-versionamento.md`, `packages/cli/CHANGELOG.md` |

**Ordem:** TG-01 → TG-02 (paralelo possível com TG-01 se o glob de teste já for conhecido, mas
a issue trava dependência serial por simplicidade) → TG-03 depende de ambos (cita o comando
de TG-02 e o `model:null` de TG-01 na doc).

## Definition of Done

- [ ] `test-author` aparece em `ACTORS` com `model: null` (sem pin) — `agent check providers`
      deixa de mostrar `(sem alias/model)` incoerente. → AP-020
- [ ] `.claude/agents/test-author.md` existe, cor laranja (herdada do roster), mandato
      restrito a testes. → AP-021
- [ ] Issue com `## TDD` aciona `test-author` antes do implementor; issue sem a seção segue
      idêntica a hoje. → AP-022
- [ ] `github check test-lock <N>` detecta edição de teste pós-lock e reporta `error`; passa
      limpo quando não há violação ou não há marcador. → AP-023
- [ ] `pr-reviewer` trata violação de test-lock como bloqueante. → AP-024
- [ ] `agent check persona/roster/providers test-author` funcionam como os demais papéis
      `llm`. → AP-025
- [ ] Docs atualizadas (orquestrador, skill, personas-e-versionamento, CHANGELOG). → AP-026
- [ ] Gates verdes: `cd packages/cli && node --test`.
