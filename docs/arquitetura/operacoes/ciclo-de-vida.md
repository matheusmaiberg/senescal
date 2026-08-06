# Ciclo de vida de uma task

> **Público:** humano coordenador (experiente ou novo no prismanage).  
> **Pergunta que responde:** "Como uma necessidade vira código mergeado — e onde eu entro nessa história?"
>
> Este doc descreve o ciclo completo: da descoberta da necessidade até o cleanup pós-merge. Não é um tutorial passo-a-passo de comandos — é um **mapa das fases, decisões e pontos de controle**. Para os comandos exatos, veja os `--help` de cada subcommand ou `prismanage list`.

---

## 1. O ciclo em três atos

Toda task no prismanage passa por três grandes fases:

```
┌─────────────┐      ┌──────────────┐      ┌─────────────┐
│  PRÉ-CICLO  │ ───▶ │ CICLO PRINC. │ ───▶ │  PÓS-CICLO  │
│  Descoberta │      │  7 fases /   │      │  Cleanup +  │
│  → Issue    │      │  11 passos   │      │  Aprendizado│
└─────────────┘      └──────────────┘      └─────────────┘
```

```mermaid
graph TD
    subgraph "PRÉ-CICLO — Da necessidade à issue"
        A[Descoberta da necessidade] --> B{Issue agora<br>ou depois?}
        B -->|Não| B1[Registrar em falhas.md]
        B -->|Sim| C[Check context + queue]
        C --> D{Issue já existe<br>ou criar?}
        D -->|Criar| E[Criar issue com playbook]
        D -->|Existe| F[Validar playbook<br>check playbook + gates]
        E --> F
        F --> G{Passou nos checks?}
        G -->|Não| E
        G -->|Sim| H
    end

    subgraph "CICLO PRINCIPAL — Workflow automatizado (7 fases)"
        H[1. Start<br>sync start] --> I[2. Classify<br>descobre papel]
        I --> J[3. Implement<br>agente codifica]
        J --> J1{Ambiguidade?}
        J1 -->|Sim| J2[Re-especificar playbook]
        J2 --> H
        J1 -->|Não| K[4. Push<br>sync push]
        K --> L[5. PR<br>sync pr]
        L --> M[6. Review<br>pr-reviewer]
        M --> N{Verdict?}
        N -->|approve| O[7. Done<br>sync done]
        N -->|needs_fixes| J
        N -->|reject| J2
        O --> P{Confirma merge?}
        P -->|Não| Q[Cancelar]
        P -->|Sim| R
    end

    subgraph "PÓS-CICLO — Cleanup e aprendizado"
        R[Cleanup<br>branch + milestone] --> S{Análise de<br>meta-aprendizado?}
        S -->|Sim| T[Analista<br>protocolo falhas.md]
        S -->|Não| U[Fim]
        T --> U
    end

    style B fill:#fff3cd,stroke:#856404
    style D fill:#fff3cd,stroke:#856404
    style G fill:#fff3cd,stroke:#856404
    style J1 fill:#fff3cd,stroke:#856404
    style N fill:#fff3cd,stroke:#856404
    style P fill:#fff3cd,stroke:#856404
    style S fill:#fff3cd,stroke:#856404
```

> **Legenda:** losangos amarelos = decisões humanas. Retângulos = fases automáticas ou executadas por agentes.

- **Pré-ciclo:** a necessidade vira issue com playbook (estado atual + especificação + critérios + perguntas bloqueantes).
- **Ciclo principal:** a issue é implementada, revisada e mergeada. Existe em **duas camadas** — o workflow automatizado (7 fases) e o fluxo manual detalhado (11 passos).
- **Pós-ciclo:** cleanup da branch, atualização de milestone, e opcionalmente análise de meta-aprendizado.

Nas seções seguintes, cada fase com suas decisões humanas destacadas.

---

## 2. Pré-ciclo: da necessidade à issue

O pré-ciclo transforma uma necessidade em uma issue executável. Quatro etapas:

| Etapa | O que fazer | Comando | Decisão humana |
|---|---|---|---|
| **Descoberta** | Perceber que algo precisa mudar (bug, feature, melhoria, dependência quebrada) | — | ⚠ Issue agora ou depois? Se depois, registre em `.prismanage/falhas.md` com `prismanage tools make flaw` |
| **Contexto** | Saber onde você está (branch, PR, task) e qual a próxima issue do milestone | `prismanage github check context` + `check queue` | ⚠ Issue já existe ou criar? Se existe, pule para Validação |
| **Criação** | Criar issue com playbook completo (estado atual + especificação + critérios + perguntas bloqueantes) | `prismanage github make issue --title "..." --body-file ./playbook.md --milestone <N>` | ⚠ Playbook está completo? Um playbook incompleto gera ambiguidade e retrabalho |
| **Validação** | Validar que a issue tem as seções obrigatórias e os gates rodam (read-only) | `prismanage github check playbook <N>` + `check gates <N>` | ⚠ Passou nos checks? Se não, corrija e revalide |

**Detalhes do playbook** (etapa Criação): o `--body-file` lê um markdown com formato obrigatório:

1. **Estado atual parseado** — trechos reais dos arquivos (interfaces, modelos, assinaturas), não só paths
2. **Especificação exata** — o que mudar, com exemplos de código quando aplicável
3. **Critérios de aceite verificáveis** — comandos que o agente roda para se autovalidar (`tsc --noEmit`, `prisma validate`, etc.)
4. **Perguntas bloqueantes** — "se X for ambíguo, PARE e comente na issue"

---

## 3. Ciclo principal: duas camadas

O ciclo principal pode ser executado de **duas formas**:

- **Workflow automatizado** (`prismanage-task`) — 7 fases, orquestração automática, ideal para uma sessão por working dir
- **Fluxo manual** (skill `prismanage-orchestrator`) — 11 passos, controle fino, ideal para multi-agente ou quando você precisa decidir a cada passo

Ambos chegam ao mesmo resultado. O workflow automatiza o fluxo manual — se você entende o manual, entende o automatizado.

### 3.1 Camada de superfície: workflow automatizado (7 fases)

O workflow `prismanage-task` executa:

```
Start → Classify → Implement → Push → PR → Review → Done
```

**Fase 1 — Start:** inicia a issue e cria a branch (`prismanage github sync start`).

> ⚠ **DECISÃO HUMANA:** A issue já tem branch, ou o start precisa criar?  
> Se a branch já existe (ex: você criou manualmente), passe `--branch` ou `issue_number` + `branch` como args. Se não existe, o start cria a partir de `master`.

**Fase 2 — Classify:** descobre qual papel de implementor usar (roster do config). Se houver múltiplos papéis, um agente classificador escolhe o mais adequado ao tipo de trabalho.

> ⚠ **DECISÃO HUMANA:** (automática) O classificador escolhe o papel. Se você discordar, cancele o workflow e rode manual, escolhendo o papel explicitamente.

**Fase 3 — Implement:** delega a um agente implementador (persona do roster). O agente carrega o contexto via `prismanage github check packet <N> --role implementor`, implementa, valida e commita.

> ⚠ **DECISÃO HUMANA:** (automática) O implementador segue o playbook. Se devolver ambiguidade (`ok=false`), o workflow aborta — você decide se re-especifica a issue ou cancela.

**Fase 4 — Push:** push seguro via `prismanage github sync push` (nunca `git push` direto).

> ⚠ **DECISÃO HUMANA:** (automática) O push só acontece se o preflight de isolamento passar (sem risco de colisão com outra sessão).

**Fase 5 — PR:** abre PR via `prismanage github sync pr` (resolve milestone automaticamente).

> ⚠ **DECISÃO HUMANA:** (automática) O PR é criado com `Closes #N` no body. Se já existir PR para a branch, o comando reporta "already exists" — não é erro, é idempotência.

**Fase 6 — Review:** delega a um agente revisor (`pr-reviewer`). O revisor valida lógica, tipos, segurança, e publica o review como comentário na issue.

> ⚠ **DECISÃO HUMANA:** O revisor retorna `approve`, `needs_fixes` ou `reject`. Se `needs_fixes`, você decide: volta ao implementador (máx. 2 ciclos) ou escala pro planner (3ª falha)? Se `reject`, o planner re-especifica.

**Fase 7 — Done:** merge via `prismanage github sync done` (fast-forward se limpo, confirmação humana por default).

> ⚠ **DECISÃO HUMANA:** O merge é irreversível (não é squash, é merge normal). Confirme antes de prosseguir — a menos que você tenha autorizado merge autônomo.

### 3.2 Camada profunda: fluxo manual (11 passos)

Se você precisa de controle fino (multi-agente, worktrees isoladas, TDD), siga o skill `prismanage-orchestrator` passo a passo:

1. **Contexto** — `prismanage github check context`
2. **Planejar** — escreva o playbook você mesmo (default) ou escale ao `spec-planner` (ambiguidade, arquitetura complexa, 3ª falha)
3. **Iniciar** — `prismanage github sync start "<substring>"`
4. **TDD (opcional)** — SE a issue tiver seção `## TDD`, delegue ao `test-author` (escreve testes que falham antes do implementor codar)
5. **Implementar** — delegue ao implementador com `#N + papel + task + branch` (você NÃO cola o body; o subagente auto-carrega via `check packet`)
6. **Gates** — `tsc --noEmit` · testes · `prisma validate` (se schema)
7. **Commit** — `git add <arquivos>` + `git commit -m "tipo(escopo): ..."` (nunca `git add -A`)
8. **Push** — `prismanage github sync push`
9. **PR** — `prismanage github sync pr "<substring>"`
10. **Revisar** — delegue ao `pr-reviewer` (auto-carrega contexto via `check packet`)
11. **Done** — `prismanage github sync done "<substring>"`
12. **(Opcional)** — analista de meta-análise (pós-merge, não-bloqueante)

> ⚠ **DECISÃO HUMANA (passo 2):** O playbook é direto (você escreve) ou complexo (escala pro spec-planner)?  
> Regra: default é você escrever. Escale só em ambiguidade, arquitetura complexa, ou reprovação repetida (3ª falha).

> ⚠ **DECISÃO HUMANA (passo 4):** A issue precisa de TDD?  
> Só se a issue tiver seção `## TDD` no playbook. Se não tiver, pule este passo.

> ⚠ **DECISÃO HUMANA (passo 6):** Os gates passaram?  
> Se sim, siga para 7. Se não, volte ao implementador com o output do erro.

> ⚠ **DECISÃO HUMANA (passo 10):** O revisor aprovou?  
> `approve` → siga para 11. `needs_fixes` → volte ao implementador (máx. 2 ciclos; 3ª falha → planner). `reject` → planner re-especifica.

> ⚠ **DECISÃO HUMANA (passo 11):** Confirma o merge?  
> A menos que você tenha autorizado merge autônomo, confirme antes de prosseguir.

---

## 4. Pós-ciclo: cleanup e aprendizado

### 4.1 Cleanup

Após o merge, o `sync done` faz:

- Fast-forward de `master` (se você estiver em `master` com árvore limpa)
- Apaga a branch da issue (local e remota, se `--delete-branch`)
- Atualiza o estado da issue para `CLOSED`

Se você estiver no modelo **master-fixo** (dir principal detached no topo de `master`), o `sync done` não toca a working tree — só sincroniza o remote-tracking. Para atualizar a árvore principal, rode `prismanage agent sync detach` após o merge.

> ⚠ **DECISÃO HUMANA:** A branch foi apagada corretamente?  
> Se o `sync done` reportar "pending" (master está em uso por outra worktree), a branch não é apagada automaticamente. Verifique com `git branch` e apague manualmente se necessário.

### 4.2 Analista de meta-análise (opcional)

Depois do `sync done`, você PODE invocar o agent `analista` para rodar o protocolo de meta-análise (`.prismanage/falhas.md`) sobre o ciclo que acabou de mergear.

> ⚠ **DECISÃO HUMANA:** Vale a pena rodar a análise agora?  
> A análise é **não-bloqueante** e **não-reverte** o merge. É estritamente aditiva, best-effort. Se pular, nada quebra — é um refinamento de qualidade, não um gate.  
> Rode quando: o ciclo teve problemas (retrabalho, ambiguidade, gates falhando) e você quer capturar aprendizados para o próximo ciclo.  
> Pule quando: o ciclo foi direto, sem surpresas, e você quer seguir para a próxima task.

---

## 5. Resumo visual

```
PRÉ-CICLO
  │
  ├─ Descoberta da necessidade
  │   └─ 👤 humano decide: issue agora ou depois?
  │
  ├─ Check context + queue
  │   └─ 👤 humano decide: issue já existe ou criar?
  │
  ├─ Criação de issue com playbook
  │   └─ 👤 humano decide: playbook está completo?
  │
  └─ Validação (check playbook + gates)
      └─ 👤 humano decide: passou nos checks?

CICLO PRINCIPAL (camada de superfície — 7 fases)
  │
  ├─ Start → 👤 (automática) branch existe?
  ├─ Classify → 👤 (automática) papel adequado?
  ├─ Implement → 👤 (automática) ambiguidade?
  ├─ Push → 👤 (automática) isolamento ok?
  ├─ PR → 👤 (automática) PR já existe?
  ├─ Review → 👤 humano decide: approve/needs_fixes/reject?
  └─ Done → 👤 humano confirma merge

PÓS-CICLO
  │
  ├─ Cleanup (branch, milestone)
  │   └─ 👤 humano decide: branch apagada?
  │
  └─ Analista de meta-análise (opcional)
      └─ 👤 humano decide: vale a pena analisar?
```

---

## 6. Para se aprofundar

Este doc é auto-contido, mas se você quiser entender os detalhes por trás das fases:

- **Papéis de agente** — `docs/arquitetura/operacoes/papeis.md` (a preencher) — quem entra quando, responsabilidades
- **Modelo de isolamento** — `docs/arquitetura/operacoes/isolamento.md` (a preencher) — worktree vs dir principal, quando usar cada um
- **Gates e hooks** — `docs/arquitetura/operacoes/gates-e-hooks.md` (a preencher) — o que trava o que, por quê
- **Sistemas internos** — `docs/arquitetura/sistemas/agents.md`, `worktrees.md`, `hooks.md` — como os componentes são construídos
- **Princípios de arquitetura** — `docs/arquitetura/principios/` — invariantes que todo agente deve respeitar
- **Contratos** — `docs/arquitetura/contratos/agent-packet.md`, `command-contract.md` — formatos exatos que o código espera
