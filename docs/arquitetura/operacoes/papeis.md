# Papéis de agente e o humano

> **Público:** humano coordenador (orquestrador) que delega trabalho para agentes.  
> **Pergunta que responde:** "Quem faz o quê — e quando eu preciso entrar?"
>
> Este doc descreve os papéis no ciclo de vida: os 6 agentes executáveis e o humano como aprovador/decisor. Não é a especificação técnica dos agents (essa fica em `docs/arquitetura/sistemas/agents.md`) — é o **mapa operacional** de quem entra quando, com que ferramentas, e o que nunca faz.

---

## 1. Visão geral

O prismanage tem **7 papéis** no ciclo de vida:

- **6 agentes executáveis** — orquestrador, implementador, revisor, planner, test-author, analista
- **1 humano** — aprovador/decisor, entra apenas em pontos críticos

Cada papel tem responsabilidades claras, ferramentas permitidas, e limites rígidos (o que **nunca** faz). A divisão de papéis evita que um agente faça trabalho de outro — o que gera retrabalho e bugs.

### 1.1 Tabela comparativa

| Papel | Responsabilidade principal | Ferramentas | Quando entra | O que **NUNCA** faz |
|---|---|---|---|---|
| **Humano** | Aprovar decisões críticas (merge, escalar pro planner) | — | Pontos de decisão (ver ciclo-de-vida.md) | Implementa, revisa, push, PR |
| **prismanage-orchestrator** | Orquestrar o ciclo: delega, valida, push/PR | Read, Edit, Bash | Do início ao fim do ciclo | Implementa código de produção, revisa diff |
| **github-implementor** | Implementar a issue-playbook | Read, Write, Edit, Bash, Glob, Grep | Fase Implement (após start) | Push, PR, merge, decide arquitetura |
| **pr-reviewer** | Revisar PR, retornar verdict | Read, Grep, Glob, Edit, Write, Bash | Fase Review (após PR aberto) | Merge, implementa, abre PR |
| **spec-planner** | Planejar specs e issues-playbook (escalonamento) | Read, Grep, Glob, Bash, Write, Edit | Ambiguidade, 3ª falha, arquitetura complexa | Implementa, revisa, push/PR/merge |
| **test-author** | Escrever testes TDD (opcional) | Read, Write, Edit, Bash, Glob, Grep | Fase TDD (se issue tiver `## TDD`) | Código de produção, push, PR |
| **analista** | Meta-análise pós-merge (opcional) | Read, Grep, Glob, Bash | Pós-merge (não-bloqueante) | Implementa, revisa, push, PR, merge |

---

## 2. Detalhes de cada papel

### 2.1 Humano (aprovador/decisor)

O humano **não implementa, não revisa, não abre PR**. O humano entra apenas nos **pontos de decisão** do ciclo (ver `ciclo-de-vida.md` §5 para a lista completa):

- **Decidir** se uma necessidade vira issue agora ou depois
- **Validar** se o playbook está completo antes de criar a issue
- **Confirmar** o merge antes do `sync done`
- **Escalar** para o spec-planner em caso de ambiguidade ou 3ª falha
- **Decidir** se roda a análise de meta-aprendizado pós-merge

**Quando entra:** apenas nos losangos amarelos do diagrama do ciclo-de-vida.

**O que NUNCA faz:** código de produção, revisão de diff, push, PR, merge manual.

---

### 2.2 prismanage-orchestrator (orquestrador)

O orquestrador **coordena o ciclo** — delega trabalho para os outros agentes, valida gates, faz push e abre PR. Não escreve código de produção nem revisa diff.

**Responsabilidades:**
- Escrever o playbook da issue (default) ou escalar pro spec-planner
- Delegar implementação ao github-implementor (ou test-author, se TDD)
- Delegar revisão ao pr-reviewer
- Rodar gates (`tsc --noEmit`, testes, `prisma validate`)
- Fazer push (`prismanage github sync push`)
- Abrir PR (`prismanage github sync pr`)
- Finalizar o ciclo (`prismanage github sync done`)

**Ferramentas:** Read, Edit, Bash (para rodar comandos `prismanage`)

**Quando entra:** do início ao fim do ciclo — é o fio condutor.

**O que NUNCA faz:** implementar código de produção (isso é do implementor), revisar diff (isso é do reviewer).

---

### 2.3 github-implementor (implementador)

O implementador **codifica a issue-playbook** — lê o contrato (issue), implementa a mudança mínima, valida e commita. Não decide arquitetura, não faz push, não abre PR.

**Responsabilidades:**
- Ler o playbook da issue (via `prismanage github check packet <N> --role implementor`)
- Implementar a mudança mínima especificada
- Validar gates (`tsc --noEmit`, testes)
- Commitar com arquivos específicos (nunca `git add -A`)
- Parar em ambiguidade e registrar no diário (`sync journal`)

**Ferramentas:** Read, Write, Edit, Bash, Glob, Grep

**Quando entra:** fase Implement (após `sync start` criar a branch).

**O que NUNCA faz:** push, PR, merge, decidir arquitetura, implementar extras além do playbook.

---

### 2.4 pr-reviewer (revisor)

O revisor **valida o diff** — lê o PR, identifica bugs e violações de arquitetura, retorna verdict (`approve`, `needs_fixes`, `reject`). Não mergeia, não implementa.

**Responsabilidades:**
- Ler o PR (via `prismanage github check packet <N> --role pr-reviewer`)
- Revisar lógica, tipos, segurança, arquitetura
- Publicar review como comentário na issue (`sync review --verdict`)
- Atualizar estado da issue (`sync state <N> <próximo-estado>`)

**Ferramentas:** Read, Grep, Glob, Edit, Write, Bash

**Quando entra:** fase Review (após PR aberto).

**O que NUNCA faz:** merge, implementar código, abrir PR.

---

### 2.5 spec-planner (planejador — escalonamento)

O spec-planner **planeja specs e issues-playbook** — lê o código real, decide arquitetura, escreve o contrato que o implementador segue. **Não é o default** — o orquestrador escreve o playbook diretamente na maioria dos casos.

> ⚠ **Quando escalar para o spec-planner:**
> - Issue ambígua (orquestrador não tem certeza da arquitetura)
> - 3ª falha consecutiva do implementor/reviewer (retrabalho repetido)
> - Arquitetura complexa (múltiplas camadas, dependências cruzadas)
> 
> **Default:** orquestrador escreve o playbook (economia de tokens). O spec-planner é exceção, não regra.

**Responsabilidades:**
- Ler o código real (interfaces, modelos, dependências)
- Decidir arquitetura (ports & adapters, factory/registry, camadas)
- Escrever/corrigir a issue-playbook (Estado atual + Especificação + Critérios + Perguntas bloqueantes)
- Re-especificar em caso de reprovação repetida

**Ferramentas:** Read, Grep, Glob, Bash, Write, Edit

**Quando entra:** apenas quando escalado (ambiguidade, 3ª falha, arquitetura complexa).

**O que NUNCA faz:** implementar código, revisar diff, push, PR, merge.

---

### 2.6 test-author (TDD — opcional)

O test-author **escreve testes que falham** antes do implementador codar — TDD puro. Só entra se a issue tiver seção `## TDD` no playbook.

**Responsabilidades:**
- Ler o playbook da issue
- Escrever o(s) teste(s) que falham (contrato)
- Commitar **apenas** arquivos de teste (nunca código de produção)
- Registrar test-lock no diário (`sync journal --stage testing --text "test-lock: <sha>"`)

**Ferramentas:** Read, Write, Edit, Bash, Glob, Grep

**Quando entra:** fase TDD (opcional), apenas se a issue tiver seção `## TDD`.

**O que NUNCA faz:** código de produção, push, PR, merge.

---

### 2.7 analista (meta-análise — opcional)

O analista **roda o protocolo de meta-análise** pós-merge — analisa o ciclo que acabou de ser concluído e registra aprendizados em `.prismanage/falhas.md`. Não-bloqueante, não reverte merge.

**Responsabilidades:**
- Analisar o ciclo (implementação + review + diário)
- Identificar gaps no prismanage (CLI, hooks, docs) — **nunca** no código de produção
- Registrar achados com `prismanage tools make flaw`

**Ferramentas:** Read, Grep, Glob, Bash

**Quando entra:** pós-merge (após `sync done`), opcional.

**O que NUNCA faz:** implementar, revisar, push, PR, merge.

---

## 3. Personas (recurso futuro/opcional)

Persona = nome fictício, cargo e voz de um papel. Mapeamento papel → persona fica em `.prismanage/config.json` no bloco `agents.personas`:

```json
{
  "agents": {
    "personas": {
      "github-implementor": {
        "name": "Cleverson",
        "title": "Executor",
        "voice": "direta, técnica",
        "githubLogin": "cleverson-bot",
        "tokenEnv": "CLEVERSON_GH_TOKEN"
      }
    }
  }
}
```

**Dois modos:**
- **Modo leve** (só nome ± `title`/`voice`): a persona assina pelo nome, posta com a sessão `gh auth` do dono
- **Modo completo** (`tokenEnv` declarado): exige `githubLogin` — é atômico (persona tem token próprio)

**Estado atual:** este repo **não tem personas configuradas**. O recurso existe mas é opcional — os agents usam o papel genérico (ex: "Você é o github-implementor") em vez de persona nomeada.

**Para ativar:** configure `agents.personas` no `.prismanage/config.json` e rode `prismanage setup run claude --overwrite` para provisionar os agents com as personas.

---

## 4. Como os papéis interagem

O fluxo de handoff entre papéis segue o ciclo-de-vida (ver `ciclo-de-vida.md` para detalhes):

```
Humano (decide criar issue)
  ↓
Orquestrador (escreve playbook)
  ↓ (se ambíguo)
Spec-planner (re-especifica)
  ↓
Orquestrador (delega implementação)
  ↓
Implementador (codifica)
  ↓
Orquestrador (valida gates, push, PR)
  ↓
Revisor (valida diff, retorna verdict)
  ↓ (se needs_fixes)
Implementador (corrige) → Revisor (re-revisa) → ... (máx. 2 ciclos)
  ↓ (se approve)
Orquestrador (humano confirma merge, sync done)
  ↓
Analista (opcional, meta-análise)
```

**Regras de handoff:**
- O orquestrador **nunca** cola o body da issue no prompt do agente — passa só `#N + papel + task`; o agente carrega o contexto via `prismanage github check packet <N> --role <papel>`
- O implementador **nunca** faz push/PR — o orquestrador faz
- O revisor **nunca** mergeia — o orquestrador faz (com confirmação humana)
- O spec-planner **nunca** implementa — só planeja

---

## 5. Para se aprofundar

- **Ciclo de vida completo** — `docs/arquitetura/operacoes/ciclo-de-vida.md` — fases, decisões, fluxos
- **Contrato técnico dos agents** — `docs/arquitetura/sistemas/agents.md` — frontmatter, personas, packet
- **Modelo de isolamento** — `docs/arquitetura/operacoes/isolamento.md` (a preencher) — worktree vs dir principal
- **Gates e hooks** — `docs/arquitetura/operacoes/gates-e-hooks.md` (a preencher) — o que trava o que
