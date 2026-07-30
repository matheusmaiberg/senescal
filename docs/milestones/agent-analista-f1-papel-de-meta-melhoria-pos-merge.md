# agent-analista/f1 — Papel de meta-melhoria pós-merge (Prismanage Analisador)

> **Milestone doc** — fonte de verdade da fase. Feature: `agent-analista` (feature NOVA,
> não é continuação de `agent-pipeline` — ver "Por que feature própria" abaixo) · Prefixo
> EARS: `AA` · Papéis: orquestrador escreve o playbook direto → `github-implementor`
> implementa → `pr-reviewer` revisa.

## Por que feature própria (não uma fase de `agent-pipeline`)

O roadmap original de `agent-pipeline` (`docs/milestones/agent-pipeline-f1-...md`, seção
"Roadmap das fases seguintes") só vai até f4 (paralelismo/unificação) e é sobre o CICLO DE
UMA ISSUE (testar → implementar → revisar → paralelizar). O papel `analista` desta fase é
estruturalmente diferente: roda DEPOIS do merge, sobre o PRÓPRIO prismanage (CLI/hooks/docs),
não sobre o código de produção do consumidor. Não existe reserva prévia para ele em
`lib/roles.mjs` (ao contrário de `test-author`/`quality-gate`, que já eram slots
reservados) — é um papel genuinamente novo, então ganha slug próprio em vez de forçar um
"f5" que não está no roadmap combinado.

## Origem e prior art (leitura obrigatória)

Este papel **formaliza e estende** um mecanismo que já existe, hoje só como PROTOCOLO
INFORMAL em texto (não um papel com agent `.md`/persona/registro):

- `.prismanage/falhas.md` (linhas 1-36) já documenta um "Protocolo de análise" — rodar no
  fim de toda issue, lendo `.prismanage/git-gh-cru.log`, revisando a própria sessão por
  sugestões `!` ao humano, e chamando `prismanage tools make flaw` para cada achado NOVO
  (dedup por slug). Hoje isso é uma INSTRUÇÃO em markdown que QUALQUER subagente pode seguir
  ou ignorar — sem dono, sem persona, sem cor no roster.
- `packages/cli/src/tools/make/flaw.mjs` já é o mecanismo de registro (dedup por slug,
  idempotente, com `--dry-run`) — este milestone **reaproveita**, não substitui.
- O que falta: (a) um PAPEL nomeado que o orquestrador possa invocar de forma consistente
  (como já faz com `pr-reviewer`); (b) fechar o loop entre "documentar a falha em
  `falhas.md`" e "virar trabalho acionável" — hoje um achado P0/P1 fica só em markdown até
  alguém, manualmente, rodar `github make issue` (ex.: ver `Casa: app-layer/f1` em várias
  entradas de `falhas.md` que JÁ viraram milestone/issues manualmente, sem automação).

## Objetivo

Criar o papel `analista` (persona: a decidir na TG-01) — subagente Claude Code invocado
pelo orquestrador APÓS `sync done` (nunca antes; nunca bloqueia o merge) que roda o
protocolo já documentado em `falhas.md` de forma consistente, e fecha o loop
achado→issue: quando `tools make flaw` registra um achado com severidade `P0`/`P1`, uma
issue GitHub REAL é aberta automaticamente (antes, isso exigia um passo manual).

## Requisitos EARS

- **AA-001** — O sistema deve declarar o papel `analista` no registro unificado
  (`lib/roles.mjs`): `kind:'llm'`, `model:null` (sem pin, mesmo invariante de todo papel),
  `claudeAgent:'analista'`, `color` distinta das 6 já usadas (blue/cyan/orange/purple/
  red/green) — reservar `yellow`.
- **AA-002** — O sistema deve prover uma persona (`.prismanage/agents.json`) e um agent
  Claude Code (`.claude/agents/analista.md` + template) cujo mandato é: analisar o ciclo de
  UMA issue já mergeada (implementação + review + journal) procurando gaps no PRÓPRIO
  prismanage (CLI, hooks, docs) — nunca no código de produção do consumidor.
- **AA-003** — O sistema deve prover `prismanage tools make flaw --open-issue`: quando a
  flag está presente E a severidade (`--sev`) é `P0` ou `P1`, ALÉM de registrar em
  `falhas.md` (comportamento já existente, preservado), deve criar uma issue GitHub real
  (label mapeada de `error`, título = `--titulo`, corpo = os campos da flaw + referência ao
  `--casa`). Severidade `P2`/`surface` NUNCA abre issue automaticamente (mantém o filtro
  atual de "nem tudo vira issue").
- **AA-004** — SE `tools make flaw --open-issue` for chamado sobre um slug JÁ registrado
  (dedup existente), o sistema NÃO deve criar issue duplicada — mesma regra de dedup por
  slug já aplicada ao registro em markdown se estende à criação de issue (reaproveita
  `hasFlawSlug`).
- **AA-005** — O orquestrador deve, OPCIONALMENTE e de forma NÃO-BLOQUEANTE, invocar
  `analista` depois de `prismanage github sync done` ter sucesso — nunca antes do merge,
  nunca condicionando o merge ao resultado da análise.
- **AA-006** — A criação de issue via `--open-issue` deve reusar a MESMA rotina de baixo
  nível que `github make issue` usa para criar a issue no GitHub (extração DRY de
  `github/make/issue.mjs`) — não duplicar a chamada a `gh issue create`.

## Sub-issues (ordem de execução)

| # | Task group | Depende de | EARS |
|---|---|---|---|
| **TG-01** | Registro (`roles.mjs`, `agents.json`, agent `.md`) | — | AA-001, AA-002 |
| **TG-02** | `tools make flaw --open-issue` + extração DRY de `createSimpleIssue` | — | AA-003, AA-004, AA-006 |
| **TG-03** | Wiring no orquestrador (fase pós-merge, não-bloqueante) + doc `falhas.md` | TG-01, TG-02 | AA-005 |

**TG-01 e TG-02 são independentes** (podem rodar em paralelo, worktrees distintas) — TG-03
depende de ambos porque cita o agent (TG-01) e o comando (TG-02) na doc do orquestrador.

## Definition of Done

- [ ] `analista` aparece em `agent check roster`/`providers`/`persona` como os demais
      papéis `llm`. → AA-001, AA-002
- [ ] `tools make flaw --sev P0 ... --open-issue` cria issue real; `--sev P2 ...
      --open-issue` NÃO cria (ainda registra em markdown). → AA-003
- [ ] Chamar de novo com o mesmo slug não duplica a issue. → AA-004
- [ ] Orquestrador documenta o passo pós-merge como best-effort/não-bloqueante. → AA-005
- [ ] `createSimpleIssue` é a ÚNICA função que chama `gh issue create` nesse domínio,
      consumida tanto por `github make issue` quanto por `tools make flaw`. → AA-006
- [ ] Gates verdes: `cd packages/cli && node --test`.
