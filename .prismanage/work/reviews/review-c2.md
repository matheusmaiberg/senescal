# Review c2 — PR #361 / Issue #349 (F0 — Mapeamento de migração)

**Verdict: needs_fixes** (ciclo 2) · revisor: Ravi Salles (pr-reviewer) · HEAD revisado: `f9da68c`

## Status das 4 correções do c1 — todas aplicadas ✅

1. Tabelas-resumo nas Seções 1-4 — presentes (`grep -c '^|'` = 95 ≥ 60).
2. `CLASSIFY_SCHEMA` lista os 2 sites (prismanage-task L205-209 E implement-milestone L227-231) — confirmado (linhas 324 e 414 do doc).
3. Artefato LLM removido — zero `特别注意`; "Atenção" em pt-BR (linha 522).
4. Linhas `packetBlock` e `personaPreamble`/`personaNote` na Seção 5 — presentes (linhas 703-704).

## Gates — todos verdes ✅

Arquivo existe · 6 títulos de seção literais · 38 `###` (≥ 25) · 95 `|` (≥ 60) · zero TODO/TBD/XXX · zero `特别注意`. Contagens de linhas dos 5 workflows e 6 agents batem exatamente com o código (202/429/210/409/131; 56/220/214/167/118/124). Schemas canônicos confirmados nas linhas declaradas (L13/37/54/69/79/90/102).

## Bloqueios (correções verificadas em código — 1 passagem resolve)

### B1 (error) — `branch-reviewer.md` classificado como "sem correspondente" está ERRADO

O prompt de Review do `implement-milestone-issues.mjs` **L331-343** é cópia **literal** de `instructions/branch-reviewer.md` (verifiquei palavra por palavra: "Revise o diff da branch abaixo contra a issue-playbook…" + "pr_number: (ainda sem PR — revise a branch)" + branch/issue_number/workdir + packetBlock). O doc afirma o contrário em 4 lugares: Seção 1 detalhe ("Não duplica nenhum workflow hoje"), tabela da Seção 3 (sem linha `implement-milestone · Review`), apêndice ("(sem correspondente)") e nota de cobertura ("13 de 14… a exceção é branch-reviewer.md"). Impacto: a F1 vai pular essa conexão e o critério de sucesso da F1 ("zero prompt inline nos 5 workflows") nasce impossível. Corrigir nos 4 lugares (cobertura → 14/14; adicionar linha `implement-milestone · Review | L331-343 | branch-reviewer.md | pr-reviewer | REVIEW_SCHEMA`).

### B2 (error) — drift real do `REVIEW_SCHEMA` omitido

Confirmado em código: a cópia do `prismanage-task.mjs` adiciona `message: { type: 'string' }` na **L68**, ausente no canônico (e nas outras 3 cópias). A tabela da Seção 2 diz "sem comentário" e o detalhe não menciona o campo. O playbook (Pergunta bloqueante 1) contrata: F0 registra as 2 opções com recomendação (**promover `message` a opcional no canônico**). Sem isso, o "import canônico" ingênuo da F1 muda silenciosamente o contrato do prismanage-task. Corrigir: coluna Drift + detalhe + linha no plano (promover antes de importar).

### B3 (error) — drift duplo do `IMPL_SCHEMA` omitido + conselho que perde contrato

Confirmado: (a) a cópia do prismanage-task **não tem** a propriedade `issue_number`; (b) a do implement-milestone tem `required: ['issue_number', 'ok']` (L86) — o canônico o mantém opcional (comentário lib L50-53). O doc diz "ambos devem importar `IMPL_SCHEMA`" — seguir isso faz o implement-milestone **perder o required de `issue_number`** (checagem de cross-talk da série). Contrato do playbook: canônico + `extendSchema(IMPL_SCHEMA, { required: ['issue_number'] })` no implement-milestone — padrão documentado na própria lib (`schemas.mjs` L8-11, verifiquei). Mencionar `extendSchema` na Seção 2 e no plano.

### B4 (arquitetura) — `CLASSIFY_SCHEMA`: "manter inline" viola factory/registry + DRY contratados

O doc recomenda "Manter inline é aceitável; documentar em schemas.mjs" (Seção 2 L415-419; Seção 5 L705-706, empurrado para F5). O playbook contrata **factory `classifySchema(roles)` na lib, F1** (tabelas das Seções 2, 3 e 5 + critério de sucesso da F1). Enum dinâmico é a razão de ser uma *factory*, não uma constante — a factory centraliza exatamente o caso dinâmico, e hoje o mesmo schema está duplicado em 2 arquivos. Corrigir a recomendação e o plano (factory na lib, F1; apagar as 2 cópias).

### B5 (error) — schema errado na tabela-mestra da Seção 3

Linha "implement-milestone · Fix" declara `REVIEW_SCHEMA`. O código (agent() L363-379, opções L379) usa **`IMPL_SCHEMA`**. Corrigir para `IMPL_SCHEMA` (estendido com `issue_number` required, cf. B3).

### B6 (completude) — 3 chamadas `agent()` fora da tabela da Seção 3

Validação humana do playbook: "os 5 workflows com **todos** os `agent()` mapeados na Seção 3". Faltam: `implement-milestone · Classify` (L232-240, `classifier.md`, `CLASSIFY_SCHEMA`), `implement-milestone · Review` (L331-343, cf. B1) e `plan-milestone · Plan escalado` (L166-182, `issue-replanner.md`, `spec-planner` fixo, `PLAN_SCHEMA` — o detalhe e o apêndice citam, a tabela não).

### B7 (completude) — linhas contratadas ausentes na Seção 5 + contrato de design F1 não registrado

Faltam as linhas contratadas pelo playbook: (a) `runPrismanage` ×2 (prismanage-task L122-134 com dryRun; implement-milestone L47-56) → **adapter único na lib (port CLI, dryRun como opção — ports & adapters)**; (b) `agentType`/`isolation` hardcoded por workflow → **derivados do frontmatter via `getInstructionMeta` (registry)**. Registrar também o contrato de design F1 (Seção 3 do playbook): "agentType e isolation passam a vir do frontmatter da instruction; condicionais (ex.: agent-task só usa github-implementor quando há issue, L116/L180) viram vars opcionais `{{#if packetBlock}}`".

### B8 (completude) — Seção 6 redefine F1-F5 em conflito com as issues do milestone

O doc usa F1=schemas, F2=prompts principais, F3=prompts secundários, F4=pipeline, F5=docs residuais. O milestone (e as issues que vão CONSUMIR este doc) usa: F1=#351 (conectar a lib inteira: schemas + parsers + adapter + 14 `loadInstruction` + frontmatter), F2=#353 (reorganizar instructions em subpastas `fix/ implement/ review/ plan/ create/` — **não mencionada em lugar nenhum do doc**), F3=#355 (`.claude/personas/` com `extends` + lib/persona.mjs — o doc cita lib/persona.mjs com prioridade "F2", contradizendo o default F3 da Pergunta bloqueante 2), F4=#357 (workflows atômicos + recipes — ausente), F5=#359 (cleanup final + validação cross-repo — ausente). Colisão de rótulos (mesmo token "F2"–"F5", dois significados) no documento que é entrada dessas issues. Corrigir: manter as fases canônicas com números de issue (350/351/352/353/355/357/359) e dependências; os sub-passos internos (schemas → prompts principais → secundários → pipeline) entram como sub-itens DENTRO de F1 (#351). Idem Seção 1: registrar a conclusão contratada ("nenhuma instruction morre; reorganização em subpastas é F2 (#353)") e codificar a taxonomia-alvo na coluna "Ação".

### B9 (precisão) — 2 referências de linha erradas

- `verify-plan.md`: doc diz `plan-milestone.mjs` **L147-165**; o agent() de Verify real é L141-150, prompt **L142-148** (números do playbook, confirmados). L147-165 atravessa o fechamento do Verify e entra no setup de escalonamento. Corrigir nos 4 lugares (tabela Seção 1, detalhe, linha da Seção 5, apêndice).
- `discover-milestone.md`: doc diz **~L140-170**; o agent() de Discover real é L127-144, prompt **L128-143** (confirmado; L145+ já é lógica de isolate). Corrigir nos 4 lugares.

## Warn (não-bloqueante, aproveitar a passada)

- **W1:** `prismanage-task.mjs` — meta.phases real tem 7 fases (**Start**, Classify, Implement, Push, PR, Review, Done); o doc lista 6 (sem Start).
- **W2:** Tabela da Seção 4 omite a 2ª persona de cada role-group: **Clara Nunes** (content-implementor) e **Ravi Costa** (seo-content-reviewer) — `personas-e-versionamento.md` L13-16; a tabela do playbook listava os pares.
- **W3:** Linha 703 "packetBlock ×2" subconta — são **×3** (agent-task L65-76 **e** L137-139 + review-open-prs L73-77; o próprio detalhe de code-reviewer-task cita 137-139).
- **W4:** `planner.md` com range L92-146 invade o bloco Verify (createPrompt L92, agent() L126-129); L92-123/130 isola melhor.

## Nota ao orquestrador

Estrutura e tom do doc estão bons e ~80% das referências foram verificadas corretas em código (schemas, helpers, personas, agents, prompts de prismanage-task/agent-task/review-open-prs). Os bloqueios são erros de precisão + omissões de conteúdo contratado — todos mecânicos de corrigir com os números acima (já verificados no HEAD `f9da68c`). Não é caso de reject (nenhum redesign). Ciclo 2 de 2 — se a 3ª passada ainda reprovar, o playbook manda o spec-planner re-especificar, mas não espero isso aqui.
