---
name: senescal-orchestrator
description: |
  Orquestre a tarefa ponta-a-ponta com subagentes no repositório {{REPO_NAME}}: "toca a issue 42 até o merge", "roda a fila do milestone", "delega pro implementador", "leva essa issue até o done". Use quando VOCÊ é o agente principal e vai delegar planejar/testar/implementar/revisar (funciona no Claude Code e no Kimi Code CLI). Tarefa única SEM delegação → skill senescal, não esta.
senescal_version: {{SENESCAL_VERSION}}
agent_revision: 1
---

# senescal-orchestrator

Skill complementar ao `senescal`. Use quando você for o agente **principal**.

> **Ambiente e invariantes:** fonte única no skill `senescal`
> (`.claude/skills/senescal.md`) — WORKDIR, REPO, CLI global no PATH, convenções
> de branch/commit/PR. Não re-declare aqui. Este skill cobre só a **orquestração**.

## Política de papéis (FIXA — vale nos dois CLIs)

| Papel | Claude Code | Kimi Code | Responsabilidade |
|---|---|---|---|
| Planejar/preencher (escalonamento) | `spec-planner` | `plan` | ler código real, decidir arquitetura, escrever issue-playbook — convocado em ambiguidade, reprovação repetida (3ª falha) ou arquitetura complexa |
| Testar (TDD, opcional) | `test-author` | `test` | SOMENTE quando a issue-playbook tiver uma seção `## TDD` — escreve teste(s) que falham antes do implementor codar; commita SÓ arquivos de teste |
| Implementar | `github-implementor` | `coder` | seguir a issue à risca; PARAR em ambiguidade |
| Revisar | `pr-reviewer` | review | bloquear bug E violação de arquitetura |

Nenhum papel pina modelo — cada um herda o modelo da sessão (mecanismo do Modo A documentado em `packages/cli/docs/providers.md` § Modo A). Exceção documentada: `persona.model`, quando definido, é estampado no frontmatter do agent instalado (providers.md § Modo A).

**Planejamento por padrão é direto:** no caso comum, VOCÊ (agente principal/orquestrador) escreve a issue-playbook — sem convocar o `spec-planner` (economia de chamada de subagente). Siga o mesmo formato obrigatório (Estado atual parseado + Especificação + Critérios de aceite + Perguntas bloqueantes) e os mesmos princípios de arquitetura abaixo. **Escale para o `spec-planner`** quando: a issue for ambígua ou você não tiver certeza da arquitetura; a implementação/revisão reprovar pela 3ª vez; ou uma verificação determinística (`check ears`/`check playbook`/`check queue`) reprovar o playbook que você escreveu.

Regras duras: código de produção só pelo implementador; nenhum diff vira PR sem `approve` do revisor; issue sem formato playbook (escrita por você ou pelo spec-planner) precisa ser corrigida antes de implementar; todo handoff carrega só `#N + papel + task` (NUNCA o body na sua janela) — o subagente auto-carrega o contexto com `senescal github check packet #N --role <papel>` (fallback se degradar: `gh issue view #N --json state,body`). A issue segue sendo o contrato, nunca memória de sessão.

Princípios de arquitetura que toda issue-playbook precisa impor e o revisor bloqueia: **ports & adapters, factory/registry, ISP (capacidades segregadas), DRY absoluto, data layer isolada, sempre expansível** — mesmo em código pequeno.

**Micro-exemplo de delegação (prompt → retorno):**

> "Implemente a issue #42. Papel: implementor. Branch: fix/issue-42. Carregue o contexto com `senescal github check packet 42 --role implementor` e siga o playbook; pare em ambiguidade."
> Retorno esperado: "PR #N aberto, gates verdes, desvios: nenhum" — ou a dúvida registrada no journal. Nunca o body colado de volta.

## Fases do fluxo

1. **Contexto**: `senescal github check context`
2. **Planejar**: issue sem playbook → escreva você mesmo (Estado atual parseado + Especificação + Critérios de aceite + Perguntas bloqueantes); escale ao `spec-planner` em ambiguidade, arquitetura complexa ou reprovação repetida (3ª falha)
3. **Iniciar**: `senescal github sync start "<substring>"`
4. **Testar (opcional, TDD)**: SE a issue tiver seção `## TDD` → delegue ao `test-author` (mesma branch, `#N + papel test-author + task`); ao terminar ele registra `sync journal N --stage testing --text "test-lock: <sha>" --actor test-author` — rode `senescal github check test-lock N` ANTES de liberar o implementador (deve passar limpo, sem violação ainda). SE a issue NÃO tiver `## TDD` → pule este passo, siga direto pro próximo (comportamento idêntico a hoje)
5. **Implementar**: delegue ao implementador com `#N + papel (implementor) + task + branch` (você NÃO cola o body) — o subagente auto-carrega o contexto via `senescal github check packet #N --role implementor`
   - devolveu ambiguidade → volta ao planner, não force
6. **Gates**: `senescal github check gates N` — tudo verde ANTES do commit; falhou → volta ao implementador com o output. (Os checks concretos do projeto — ex.: tsc, prisma validate, suíte de testes — são declarados no bloco gates da issue; aqui o mecanismo canônico é o comando, não uma lista hardcoded.)
   - SE esta issue passou pelo passo 4 (TDD): rode `senescal github check test-lock N` de novo, DEPOIS do implementor commitar — deve continuar passando (nenhum arquivo de teste tocado); falhou → devolva ao implementador (é bloqueante, igual a um teste que quebrou)
7. **Commit**: `git add <arquivos>` + `git commit -m "tipo(escopo): ..."`
8. **Push**: `senescal github sync push`
9. **PR**: `senescal github sync pr "<substring>"`
10. **Revisar**: `pr-reviewer` → `needs_fixes` volta ao implementador (máx. 2 ciclos; 3ª falha → planner re-especifica); `reject` → planner
11. **Done**: `senescal github sync done "<substring>"`
12. **(Opcional, não-bloqueante)**: Depois de `sync done` retornar sucesso, você PODE invocar o
    agent `analista` para rodar o protocolo de meta-análise já documentado em
    `.senescal/falhas.md` sobre o ciclo que acabou de mergear. Isto NUNCA bloqueia nem
    reverte o merge — é estritamente aditivo, best-effort. Se pular este passo, nada quebra;
    é um refinamento de qualidade, não um gate.

> Antes de `done`, peça confirmação humana a menos que o usuário tenha autorizado merge autônomo.

## Bugs fora de escopo (descoberta lateral)

Handoff a subagente (implementor/reviewer) já embute esta regra por padrão —
não precisa repetir a cada delegação, é invariante do papel (ver agent
definitions): bug/hole notado FORA do escopo da issue atual (dependência
quebrada, teste pré-existente falho, comando senescal com resultado errado)
NUNCA vira fix ad-hoc nem justifica tocar em outra worktree. O subagente
registra com `senescal tools make flaw --sev <P0|P1|P2|surface> --slug <s>
--titulo "..." --onde "arquivo:linha" --sintoma "..." --fix "..." --casa
<#issue-atual> --origem <cru-direto|handoff-humano|resultado-errado>`
(`.senescal/falhas.md`, dedup por slug) e segue o fluxo normal da SUA issue.

**Caso específico — sugerir `!` ao humano NÃO é workaround normal:** se você
(ou o subagente) está prestes a escrever "digite `! <comando>`" pro usuário
rodar um `git`/`gh` cru — isso é o MESMO tipo de buraco de um comando cru
rodado direto pela IA (`pretool-senescal-lock.mjs` teria travado/logado se
você tivesse rodado via Bash), só que invisível: passa por FORA do Bash tool,
nenhum hook vê, não entra em `.senescal/git-gh-cru.log`. Acontece o tempo
todo com `gh` (comentar PR, ver run de Actions, etc.). **Registre a falha NO
MESMO TURNO** em que sugerir o `!` — com `--origem handoff-humano` — em vez de
adiar pro fim da issue (não vai sobrar rastro nenhum pra reler depois).

## No Claude Code

Use os agentes e workflows nativos:

- `.claude/agents/spec-planner.md`
- `.claude/agents/senescal-orchestrator.md`
- `.claude/agents/github-implementor.md`
- `.claude/agents/pr-reviewer.md`
- `.claude/workflows/senescal-task.mjs`

## No Kimi Code CLI

O Kimi não tem workflows/hooks nativos. Use a ferramenta `Agent` mapeando a MESMA política:

- `subagent_type: explore` — contexto e pesquisa (parse de arquivos p/ o planner)
- `subagent_type: plan` — papel do spec-planner
- `subagent_type: test` — papel do test-author (TDD, só com seção `## TDD` na issue)
- `subagent_type: coder` — papel do github-implementor
- `subagent_type: review` — papel do pr-reviewer

Siga as mesmas fases e gates acima, executando os comandos `senescal` manualmente ou via subagentes. Os contratos JSON de input/output dos agentes (ver `.claude/agents/*.md`) valem idênticos no Kimi.

## Invariantes

Ver skill `senescal` (`.claude/skills/senescal.md`) — fonte única. Não redeclare aqui.
