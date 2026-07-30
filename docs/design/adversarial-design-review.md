# Pipeline de design adversarial — pesquisa → proposta → crítica → fechamento

> Status: padrão observado e documentado a partir de um caso real (fimdatrilha.com.br,
> 2026-07-22 — bagunça de precificação de quarto/restaurante)
> Não é um comando novo do CLI — é uma sequência de `Agent()`/subagentes que o
> orquestrador já consegue montar hoje com as primitivas existentes. Este doc existe
> pra virar hábito repetível, não reinventado a cada vez.

## 1. O que é

Para problemas que são **arquiteturais, não pontuais** — múltiplas fontes de verdade
divergentes, dado de produção real em jogo, retrabalho caro se a decisão sair errada —
uma única passada de "investigar e propor" não é confiável o suficiente. O padrão
usa **modelos diferentes em papéis diferentes**, cada um com um único trabalho, numa
ordem que faz a etapa cara (opus) só rodar depois que a etapa barata (sonnet) já
reduziu a incerteza, e a crítica adversarial só rodar depois que já existe algo
concreto pra atacar.

## 2. O pipeline (6 estágios, no caso real que gerou este doc)

| # | Estágio | Papel | Modelo | Entrada | Saída |
|---|---|---|---|---|---|
| 1 | Pesquisa inicial | investigar o código real, não confiar em memória de sessão | sonnet (fork) | pergunta aberta do dono | diagnóstico factual, file:line |
| 2 | Aprofundamento dirigido | o dono trouxe evidência concreta (screenshot de um bug real) que a pesquisa (1) não tinha capturado — disparou uma 2ª rodada focada só nesse caso | sonnet (fork) | achado concreto do dono | achado novo que (1) não tinha visto |
| 3 | View visual | achados densos (múltiplas fontes de dado, múltiplos bugs) viram Artifact — diagrama + tabelas — em vez de texto corrido | (o orquestrador monta, não um subagente) | saída de (1)+(2) | Artifact publicado pro dono revisar |
| 4 | Proposta de arquitetura | desenhar o schema/solução — pedido explícito do dono pra usar o modelo mais caro aqui | **opus** | contexto acumulado de (1)+(2) | schema proposto, queries de exemplo, remove/adiciona, faseamento — 2º Artifact |
| 5 | Crítica adversarial | UM trabalho só: atacar a proposta de (4), verificar as afirmações mais arriscadas contra o código real, achar gaps | modelo diferente do que propôs (no caso, **fable**, sob autorização pontual do dono — ver §5) | contexto MÁXIMO front-loaded de (1)-(4) | lista de gaps confirmados/refutados + veredito |
| 6 | Fechamento + issues reais | resolver cada gap achado em (5) com decisão de design explícita (inclusive rejeitando parte da proposta de (4) quando o código não sustenta), só então criar/editar issues de verdade | **opus** (spec-planner) | contexto de (1)-(5), denso | milestone + issues playbook, EARS, dependências |

Depois do fechamento, o padrão normal de implementação (`github-implementor` sonnet →
gates → `pr-reviewer` → merge com aprovação humana) segue como já documentado em
`.claude/skills/prismanage-orchestrator.md` — este doc cobre só a parte que vem
**antes** da primeira issue existir.

## 3. Por que a ordem importa

- **Pesquisa solta (sonnet) antes de comprometer com arquitetura (opus).** Opus é caro
  e é fácil ele produzir uma proposta elegante em cima de premissas erradas se ninguém
  verificou o código primeiro. Sonnet faz esse trabalho de descoberta bem e barato.
- **Crítica adversarial só depois de existir uma proposta concreta.** Pedir pra um
  segundo modelo "revisar a arquitetura" sem uma proposta escrita produz generalidades.
  Pedir pra ele **atacar** afirmações específicas ("verifique se X é real, ache o que
  ficou de fora") produz achados verificáveis — no caso real, a crítica encontrou que
  um dos bugs originais era **pior** do que a pesquisa (1) tinha relatado (uma
  armadilha de UX ativa, não só um dado congelado) e que parte do desenho da proposta
  (4) contradizia uma constraint que já existia no schema.
- **Fechamento de gaps só depois do adversarial ter terminado.** Sem isso, o
  spec-planner escreveria issues em cima da proposta (4) sem saber que ela tinha
  furos — e "PARE em ambiguidade" (regra do implementador) só funciona se a
  ambiguidade já não foi resolvida numa fase antes.

## 4. Quando vale a pena vs. quando é overkill

**Vale a pena quando:**
- Múltiplas fontes de dado divergentes decidindo a mesma coisa (o sintoma clássico:
  "por que o preço aqui é diferente do preço ali?")
- Existe dado de produção real em jogo (pagamento, reserva) — o custo de uma decisão
  errada é alto o suficiente pra justificar gastar mais tokens verificando antes
- Já existe um plano escrito anteriormente que ninguém rodou — vale a pena checar se
  ele ainda é válido antes de descartá-lo ou assumi-lo como certo
- O dono quer **decidir**, não só receber um fix — o pipeline produz material de
  decisão (Artifacts, opções com tradeoffs), não uma PR pronta

**É overkill quando:**
- O bug é local, com causa raiz óbvia e sem ambiguidade de arquitetura — vai direto
  pro `github-implementor`, sem todo esse andaime
- Não tem dado de produção em risco — uma pesquisa sonnet + uma issue já resolve
- O dono só quer "conserta isso", não "me mostra as opções"

## 5. Contexto máximo front-loaded — por que importa pro estágio adversarial

O estágio 5 (crítica) recebeu, no prompt inicial, o resumo denso de TODAS as 4 rodadas
anteriores — cada afirmação de risco já nomeada, cada file:line já apontado, a
proposta inteira resumida. Isso não é conveniência — é o que permite o subagente
gastar o orçamento dele em **verificar e achar furos**, não em re-explorar o repo do
zero. Um agente adversarial que recebe só "revise esta proposta" sem contexto acumulado
vai gastar a maior parte do trabalho redescobrindo o que os estágios 1-4 já sabiam, e
sobra pouco pra crítica de verdade.

Regra prática: quando for montar o prompt do estágio adversarial, copie os achados
das rodadas anteriores **verbatim** (com file:line), não um resumo do resumo.

## 6. Confirmação humana em linguagem simples — não pule esta parte

Depois do fechamento (estágio 6), o spec-planner produziu perguntas bloqueantes
tecnicamente precisas. O dono não entendeu duas delas de primeira. A resposta certa
não foi reformular com mais jargão — foi voltar pro **caso concreto** que ele já tinha
visto (o quarto com preço zerado) e explicar a pergunta nesses termos, confirmando o
entendimento dele de volta antes de considerar resolvido. Competência técnica em CLI/git
não implica absorver terminologia de schema de banco sem exemplo. Isso vale mesmo
quando o dono é tecnicamente forte — jargão de domínio específico (schema, precedência
de dado) é diferente de familiaridade geral com ferramentas de dev.

## 7. Artifact (view visual) vs. texto no chat

Use Artifact quando a informação tem **múltiplas dimensões que se cruzam** — schema
com várias fontes, bugs com file:line, opções com tradeoffs — porque uma tabela/diagrama
deixa a comparação escaneável de um jeito que texto corrido não deixa. Não use pra
achados simples de uma dimensão só (isso é ruído visual sem ganho). No caso real, os
dois Artifacts (auditoria da data layer + proposta de arquitetura) foram o que permitiu
o dono revisar e responder com precisão ("acho que diferente...") em vez de só
concordar por cansaço de ler texto denso.

## 8. Estado atual da integração no prismanage

Hoje isto é 100% orquestração manual — o orquestrador monta cada `Agent()` na mão,
escolhendo modelo e escrevendo o prompt denso de handoff. Não existe comando/workflow
dedicado. Candidatos a virar primitiva determinística no futuro (na linha do que
`specs-as-milestones.md` §4 já fez pra spec→milestone):

| Possível plugin | Função |
|---|---|
| `github check design-readiness <issue-guarda-chuva>` | confere se uma issue arquitetural tem os artefatos deste pipeline (pesquisa, proposta, crítica, fechamento) antes de liberar pro spec-planner escrever issues executáveis |
| Workflow `adversarial-design` (via `Workflow` tool) | fixa a sequência pipeline(pesquisa) → agent(opus, proposta) → agent(modelo B, crítica) → agent(opus, fechamento), com o front-load de contexto automatizado entre estágios | 

Não implementado ainda — registrado aqui como direção, não como escopo comprometido.
