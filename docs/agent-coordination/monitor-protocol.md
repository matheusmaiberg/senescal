# Protocolo de Monitoramento de Agentes via Monitor Tool

> **Autor:** Jana Duarte (planejadora agent-comms) - **Data:** 2026-07-31
> **Status:** RFC (aguardando review do coordenador e da analista)
> **Contexto:** issue #182 (camada de agentes SDK-first), roster multi-agente 3 janelas

## 1. Objetivo

O coordenador (Matheus) roda numa janela principal e precisa saber **quando** um agente
(Cleverson/executor, Nina/analista) terminou, travou ou detectou colisao - sem ficar
perguntando manualmente. O Monitor tool do Claude Code pode rodar scripts em background e
notificar o coordenador quando o script imprime uma linha.

Este documento define:
- **O que** o Monitor poll (fontes de verdade ja existentes)
- **Como** o script detecta eventos relevantes (state transitions, nao polling cego)
- **Quando** notificar (so eventos de interesse - baixo ruido)
- **Como** notificar (formato da linha que o Monitor repassa ao coordenador)

**Nao** define: implementacao do script (isso e tarefa do Cleverson). Este doc e o contrato.

## 2. Fontes de verdade (ja existem - zero codigo novo no prismanage)

O sistema ja tem toda a infraestrutura de observabilidade. O Monitor so precisa **ler**:

| Fonte | O que contem | Comando de leitura |
|---|---|---|
| `.prismanage/agents-state.json` | `session_id`, `persona`, `worktree_path`, `active_issue`, `last_heartbeat` (por sessao) | `prismanage agent check list --json` |
| `.prismanage/agent-comms/<spoke>-inbox.md` | Log append-only de mensagens hub-spoke com timestamp | `prismanage agent check list --json` (campo `mailbox_last_activity`) |
| `git worktree list` | Ground truth de worktrees vivas (ja consumido pelo resolver) | Embutido no `agent check list` |
| `git log -1` por branch de agente | Ultimo commit (sha, timestamp, mensagem) | Embutido no `agent check list` (campo `lastCommit`) |

**O comando canonico e `prismanage agent check list --json`.** Ele ja retorna TUDO que o
monitor precisa: lista de agentes com `role`, `active_issue`, `last_heartbeat`,
`mailbox_last_activity`, `dirty`, `ahead`, `behind`, `collision`, `lastCommit`. Nao
precisamos criar nenhum comando novo.

## 3. Eventos a notificar (state transitions, nao polling cego)

O monitor **nao** notifica a cada poll. Ele mantem estado local (arquivo
`.prismanage/.monitor-state.json`) e so emite linha quando detecta uma **transicao**:

| Evento | Detecao | Prioridade | Formato da notificacao |
|---|---|---|---|
| **Tarefa concluida** | `active_issue` era `#N`, agora e `null` OU mudou para outra issue | INFO | `[INFO] <persona> finalizou #N (ou migrou para #M)` |
| **Tarefa comecou** | `active_issue` era `null`, agora e `#N` | INFO | `[INFO] <persona> assumiu #N` |
| **Timeout** | `last_heartbeat` + `mailbox_last_activity` sem mudanca por > `TIMEOUT_MIN` (default: 10min) | WARN | `[WARN] <persona> sem sinal ha Xmin (ultimo: <timestamp>)` |
| **Colisao de persona** | `collision: true` no output do `agent check list` | ERROR | `[ERROR] COLISAO: 2+ sessoes com persona <role>` |
| **Colisao de arquivo** | `agent check status --json` retorna `overlaps` nao-vazio | WARN | `[WARN] COLISAO DE ARQUIVO: <file> tocado por <agent1>, <agent2>` |
| **Worktree orfa** | `orphan: true` no output | WARN | `[WARN] ORFA: worktree <name> sem branch` |
| **Merge pronto** | `ahead > 0` E `dirty: false` E `orphan: false` | INFO | `[INFO] <persona> pronto p/ merge (<N> commits ahead, arvore limpa)` |

**Regra de ouro:** cada transicao so notifica **UMA VEZ**. O monitor grava no
`.monitor-state.json` o ultimo estado conhecido por agente; na proxima poll, so emite se
o estado mudou. Isso evita spam.

### 3.1 Thresholds configuraveis

Arquivo `.prismanage/.monitor-config.json` (opcional - defaults hardcoded no script):

```json
{
  "timeout_minutes": 10,
  "poll_interval_seconds": 30,
  "notify_events": ["task_done", "task_start", "timeout", "collision_persona", "collision_file", "orphan", "merge_ready"],
  "quiet_events": ["task_start"]
}
```

## 4. Arquitetura (quem monitora quem)

```
+----------------------------------------------------------------------+
|  Janela do COORDENADOR (Matheus)                                     |
|                                                                      |
|  Claude Code (principal)                                             |
|    +-- Monitor tool (background)                                     |
|         +-- roda a cada 30s:                                         |
|              1. prismanage agent check list --json                   |
|              2. prismanage agent check status --json                 |
|              3. compara com .prismanage/.monitor-state.json          |
|              4. imprime linha se houve transicao                     |
|         +-- Claude Code le stdout -> mostra notificacao ao Matheus   |
+----------------------------------------------------------------------+
         | le (read-only)                    | escreve (read-only)
         v                                   v
+----------------------+         +-------------------------------------+
|  .prismanage/         |         |  Janelas dos AGENTES                |
|  agents-state.json    |<--------|  (Cleverson, Nina)                  |
|  agent-comms/*.md     |  upsert |    +-- escrevem heartbeat via       |
|  git worktree list    |  state  |       prismanage (ja existe)        |
+----------------------+         +-------------------------------------+
```

**O monitor e 100% read-only em relacao aos agents.** Ele nunca escreve em
`agents-state.json` nem em mailboxes. So le. O `.monitor-state.json` e estado proprio
do monitor (gitignorado, descartavel).

## 5. Protocolo de polling (contrato do script)

### 5.1 Input (o que o script le)

```bash
# A cada poll (default: 30s):
WORKDIR="$(git worktree list --porcelain | sed -n 1s/^worktree //p)"
LIST_JSON="$(cd "$WORKDIR" && prismanage agent check list --json 2>/dev/null)"
STATUS_JSON="$(cd "$WORKDIR" && prismanage agent check status --json 2>/dev/null)"
PREV_STATE="$(cat "$WORKDIR/.prismanage/.monitor-state.json" 2>/dev/null || echo {})"
```

### 5.2 Detecao de transicoes (pseudocodigo)

```
para cada agente A em LIST_JSON.agents:
  prev = PREV_STATE[A.id] ?? {}

  # Tarefa concluida
  se prev.active_issue E (A.active_issue == null OU A.active_issue != prev.active_issue):
    EMIT "[INFO] {A.persona.name} finalizou {prev.active_issue}"

  # Tarefa comecou
  se !prev.active_issue E A.active_issue:
    EMIT "[INFO] {A.persona.name} assumiu {A.active_issue}"

  # Timeout
  signal = max(A.last_heartbeat, A.mailbox_last_activity)
  se signal E (now - signal > TIMEOUT_MIN):
    EMIT "[WARN] {A.persona.name} sem sinal ha {diff}min"

  # Colisao de persona
  se A.collision:
    EMIT "[ERROR] COLISAO de persona: {A.role}"

  # Merge pronto
  se A.ahead > 0 E !A.dirty E !A.orphan E !prev.merge_ready:
    EMIT "[INFO] {A.persona.name} pronto p/ merge ({A.ahead} commits ahead)"

# Colisao de arquivo (global, nao por agente)
para cada overlap em STATUS_JSON.overlaps:
  se overlap.file NAO em PREV_STATE.overlaps:
    EMIT "[WARN] COLISAO DE ARQUIVO: {overlap.file} <- {overlap.agents}"

# Agentes desapareceram
para cada id em PREV_STATE.agents:
  se id NAO em LIST_JSON.agents:
    EMIT "[INFO] agente {id} finalizou sessao (worktree removida)"

PREV_STATE = novo estado -> escrever em .prismanage/.monitor-state.json
```

### 5.3 Output (formato da linha impressa)

Cada notificacao e **uma linha** no stdout (o Monitor tool captura isso):

```
[2026-07-31T19:42:15] [INFO] Bruno Teixeira (implementor) assumiu #327
[2026-07-31T19:55:03] [INFO] Bruno Teixeira (implementor) pronto p/ merge (3 commits ahead)
[2026-07-31T20:05:12] [WARN] Bruno Teixeira (implementor) sem sinal ha 12min (ultimo: 2026-07-31T19:53:00)
[2026-07-31T20:10:00] [WARN] COLISAO DE ARQUIVO: packages/cli/src/agent/lib/resolver.mjs <- agent/cleverson, agent/nina
[2026-07-31T20:15:00] [INFO] Ravi Salles (pr-reviewer) finalizou #327
[2026-07-31T20:15:01] [INFO] agente agent/cleverson finalizou sessao (worktree removida)
```

**Formato:** `[<ISO-timestamp>] [<LEVEL>] <mensagem>`

Levels: `INFO` (transicao normal), `WARN` (timeout/colisao de arquivo/orfa), `ERROR` (colisao de persona).

## 6. Portabilidade (Windows + Unix)

O script de polling deve ser um **arquivo Node.js `.mjs`** que roda tanto no Windows
quanto no Linux/macOS. Invariantes:

| Requisito | Solucao |
|---|---|
| Timestamp ISO | `new Date().toISOString()` (Node - portavel) |
| Comparacao de timestamps | `Date.parse()` (Node - portavel) |
| JSON parsing | `JSON.parse()` nativo (Node) |
| Leitura de arquivo | `fs.readFileSync()` (Node) |
| Escrita atomica | `fs.writeFileSync(tmp); fs.renameSync(tmp, file)` (mesma tecnica do `state.mjs`) |
| Caminhos | `$WORKDIR` via `git worktree list --porcelain` (ja documentado no CLAUDE.md) |

**Recomendacao:** implementar como `scripts/monitor-agents.mjs`. O Node e a unica
dependencia universal do repo e resolve JSON/timestamps/filesystem de forma portavel.
**Nao** usar bash+jq (jq nao vem no Windows default).

## 7. Fail-open (monitor quebra nao = trabalho para)

| Cenario | Comportamento |
|---|---|
| `prismanage agent check list` falha (exit code != 0) | Script imprime `[WARN] monitor: prismanage falhou (exit=<code>)` e segue no proximo ciclo |
| JSON corrompido | `try/catch` no parser -> imprime `[WARN] monitor: JSON invalido` e segue |
| `.monitor-state.json` corrompido | Tratar como `{}` (primeira poll, baseline) |
| Timeout do poll (>10s) | Kill o subprocesso e segue no proximo ciclo |
| `.prismanage/` nao existe | Imprime `[INFO] monitor: repo nao inicializado` e dorme |

**Invariante:** o script NUNCA trava, NUNCA lanca excecao nao-capturada, NUNCA bloqueia
o Monitor tool. Se algo der errado, imprime um WARN e segue.

## 8. Integracao com o Monitor tool do Claude Code

O Monitor tool do Claude Code aceita um comando e um intervalo. Configuracao sugerida na janela do coordenador:

```
Monitor:
  command: node scripts/monitor-agents.mjs
  interval: 30s
  working_dir: <WORKDIR>
```

O Claude Code mostra as linhas do stdout como notificacoes no chat do coordenador.
**Nao** precisa de integracao customizada - o Monitor tool ja faz o polling e a
exibicao.

### 8.1 Setup manual (uma vez por sessao do coordenador)

O coordenador inicia o Monitor tool na sua janela do Claude Code com o comando acima.
O tool roda em background e nao bloqueia o trabalho normal.

### 8.2 Parar o monitor

O Monitor tool para quando a sessao do Claude Code termina, ou quando o coordenador
explicitamente o desativa. Nao ha cleanup necessario (`.monitor-state.json` e
descartavel).

## 9. Exemplos de uso (cenarios reais)

### Cenario 1: Cleverson finaliza uma tarefa

```
[t=0]   Cleverson esta trabalhando em #327. Monitor poll: active_issue=#327, last_heartbeat=agora.
[t=30s] Cleverson termina. Agent state e atualizado: active_issue=null.
[t=30s] Monitor poll: detecta transicao active_issue: #327 -> null.
[t=30s] Monitor imprime: [2026-07-31T20:15:00] [INFO] Bruno Teixeira (implementor) finalizou #327
[t=30s] Coordenador ve a notificacao e decide: fazer review, delegar proxima tarefa, etc.
```

### Cenario 2: Nina trava (timeout)

```
[t=0]    Nina esta analisando. last_heartbeat=20:00.
[t=30s]  Monitor poll: signal=20:00, now=20:00:30. Diff < 10min. Sem notificacao.
[...]
[t=10m]  Monitor poll: now=20:10, signal=20:00. Diff = 10min.
[t=10m]  Monitor imprime: [2026-07-31T20:10:00] [WARN] Nina Duarte (analista) sem sinal ha 10min (ultimo: 2026-07-31T20:00:00)
[t=10m]  Coordenador ve o warning e verifica: Nina travou? Precisa de ajuda?
```

### Cenario 3: Colisao de arquivo detectada

```
[t=0]   Cleverson e Nina estao trabalhando em paralelo. Ambos tocam resolver.mjs.
[t=30s] Monitor roda agent check status --json. Overlaps tem resolver.mjs.
[t=30s] Monitor imprime: [WARN] COLISAO DE ARQUIVO: resolver.mjs <- agent/cleverson, agent/nina
[t=30s] Coordenador ve e decide: avisar um dos agentes para mudar de escopo.
```

### Cenario 4: Merge pronto

```
[t=0]   Cleverson commitou 3 vezes na branch agent/cleverson. Arvore limpa.
[t=30s] Monitor poll: ahead=3, dirty=false, orphan=false, merge_ready nao estava no state anterior.
[t=30s] Monitor imprime: [INFO] Bruno Teixeira (implementor) pronto p/ merge (3 commits ahead)
[t=30s] Coordenador ve e pode: rodar prismanage agent sync merge cleverson manualmente, ou delegar.
```

## 10. Arquivos novos (inventario)

| Arquivo | Proposito | Gitignorado? |
|---|---|---|
| `scripts/monitor-agents.mjs` | Script de polling (le agents-state + mailboxes + git, detecta transicoes, imprime notificacoes) | NAO (versionado) |
| `.prismanage/.monitor-state.json` | Estado do monitor (ultimo estado conhecido por agente - para detectar transicoes) | SIM (gitignorado, descartavel) |
| `.prismanage/.monitor-config.json` | Config opcional (thresholds, eventos silenciaveis) | SIM (gitignorado, opcional) |

**Atualizacao do `.gitignore`:** adicionar as duas linhas:
```
.prismanage/.monitor-state.json
.prismanage/.monitor-config.json
```

## 11. Decisoes de design (rationale)

| Decisao | Alternativa considerada | Por que esta |
|---|---|---|
| Poll de `prismanage agent check list --json` em vez de ler `agents-state.json` direto | Ler arquivo direto | O comando ja faz merge de 3 fontes (git worktree + state + mailboxes), normaliza paths, detecta colisoes. Reimplementar isso no script seria duplicar logica. |
| State transitions em vez de polling cego | Notificar a cada poll | Ruido insuportavel. Com 3 agentes e poll de 30s, seriam 6 notificacoes/minuto sem mudanca real. |
| Script Node.js em vez de bash puro | Bash + jq | jq nao vem no Windows default. Node e dependencia universal do repo. JSON parsing em bash e fragil. |
| `.monitor-state.json` separado de `agents-state.json` | Escrever no mesmo arquivo | Separacao de responsabilidades: o monitor e read-only em relacao aos agents. Misturar seria violar o contrato. |
| Poll de 30s (default) | Poll de 5s | 30s e suficiente para detectar timeout de 10min com granularidade razoavel. 5s geraria I/O desnecessario (480 polls/hora vs 120). |
| Timeout de 10min (default) | Timeout de 5min | 5min gera falsos positivos (agente pode estar lendo codigo, pensando, rodando teste longo). 10min e mais conservador. |

## 12. Invariantes (contratos que o implementador deve respeitar)

1. **Read-only em relacao aos agents.** O monitor NUNCA escreve em `agents-state.json`,
   `sessions.json`, ou mailboxes. So le.
2. **Fail-open.** O monitor NUNCA trava, NUNCA lanca excecao nao-capturada, NUNCA
   bloqueia o Monitor tool do Claude Code.
3. **Zero comandos novos no prismanage.** O monitor usa APENAS `agent check list --json`
   e `agent check status --json` (ja existentes). Se precisar de um comando novo,
   o protocolo esta errado.
4. **Portavel Windows + Unix.** O script roda no Git Bash (Windows) e no sh
   (Linux/macOS) sem modificacao.
5. **State transitions, nao polling cego.** Cada evento so notifica UMA VEZ por
   transicao. Sem spam.
6. **Descartavel.** Apagar `.monitor-state.json` e `.monitor-config.json` nao quebra
   nada. O monitor recomeca do zero na proxima poll.

## 13. Proximos passos (apos aprovacao)

1. **Cleverson** implementa `scripts/monitor-agents.mjs` seguindo este protocolo.
2. **Nina** revisa: o protocolo cobre todos os cenarios? Tem holes de race condition?
3. **Matheus** testa na janela do coordenador com 2 agentes rodando em paralelo.
4. **Jana** ajusta o protocolo baseado no feedback (se necessario).

## 14. Open questions (para discutir)

1. **Heartbeat automatico:** hoje o `last_heartbeat` e atualizado quando o agente roda
   comandos `prismanage` (via `upsertAgentState`). Um agente que so usa `git`/`gh` cru
   (fora do prismanage) nao atualiza heartbeat. Precisamos de um hook de heartbeat
   automatico (ex.: `PreToolUse` hook que atualiza heartbeat a cada tool call)?
   -> **Fora do escopo deste protocolo** (e uma feature do prismanage, nao do monitor).

2. **Notificacao push (desktop):** o Monitor tool do Claude Code mostra notificacoes no
   chat, mas o coordenador pode nao estar olhando. Precisamos de notificacao push
   (toast do sistema)? -> **Fora do escopo** (depende da capacidade do Monitor tool).

3. **Integracao com `prismanage agent sync merge`:** quando o monitor detecta merge
   pronto, o coordenador poderia delegar o merge automaticamente (sem intervencao
   humana). -> **Futuro** (precisa de mais design - merge automatico tem riscos).
