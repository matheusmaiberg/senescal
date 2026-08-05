# Review PR #298 — issue #283 (TG-02: `tools make flaw --open-issue` + extração DRY `createSimpleIssue`)

## Resumo da implementação

A PR extrai a criação de issue via `gh issue create` de `github/make/issue.mjs` para um primitivo reutilizável (`github/lib/issue-create.mjs` → `createSimpleIssue`), e adiciona a flag `--open-issue` em `tools/make/flaw.mjs` (cria issue automática só para P0/P1, fora do file-lock, com dedup天然 via ordem do código).

**Arquivos:**
- `packages/cli/src/github/lib/issue-create.mjs` (novo) — primitivo DRY
- `packages/cli/src/github/make/issue.mjs` — consome `createSimpleIssue` (refatoração mecânica)
- `packages/cli/src/tools/make/flaw.mjs` — flag `--open-issue` + seam `__setCreateIssueForTest`
- `packages/cli/test/issue-create.test.mjs` (novo) — 6 testes
- `packages/cli/test/tools-make-flaw.test.mjs` — +7 testes

---

## Análise do desvio: seams de injeção vs `mock.module()`

O playbook original pedia `mock.module()` para mockar `sh()` nos testes. O implementor documentou que `mock.module()` não está disponível no Node v24.2.0 (é experimental/staged) e usou seams de injeção no lugar.

**Veredito do desvio: ACEITÁVEL e superior.**

1. **`_sh` em `createSimpleIssue`** segue o padrão canônico já estabelecido no repo — ver `_search` em `issue-search.mjs:62` (mesma assinatura, mesmo comentário JSDoc, mesmo uso em teste). Não é uma invenção, é consistência.
2. **`__setCreateIssueForTest` em `flaw.mjs`** é explicitamente marcado `@internal`, exportado só para teste, e o próprio teste restaura o original (`__setCreateIssueForTest(_realCreateIssue)`). O mutex `withStub` serializa acesso ao module-level state entre testes paralelos — correto e defensivo.
3. **Vantagens sobre `mock.module()`:** explícito (leitor vê a dependência), determinístico (sem magia de module registry), portável (funciona em qualquer versão do Node).

---

## Findings

### ✅ Correção e lógica
- Extração mecânica preservando comportamento: tmp file lifecycle (try/finally), `parseInt(url.split('/').pop(), 10)`, propagação de erro.
- `issue.mjs` preservou toda lógica de milestone/board/dedup — apenas trocou o bloco interno.
- `--open-issue` respeita `OPEN_ISSUE_SEVS = new Set(['P0', 'P1'])` (P2 e `surface` não disparam).
- File-lock é liberado ANTES da chamada de rede (I/O de rede não segura lock local) — conforme playbook.
- `fileResult.result !== 'skipped'` impede criar issue para slug duplicado (dedup天然 pela ordem do código, sem dupla checagem — conforme playbook AA-004).

### ✅ Segurança
- Args passados como array para `sh()` (sem interpolação em string) — sem risco de shell injection.
- `--body-file` (não `--body`) — evita limite de tamanho de linha de comando e problemas de escape.
- Tmp file com `Date.now() + Math.random()` — unicidade adequada para uso não-malicioso.
- Cleanup do tmp em `finally` — incluso no teste que prova cleanup mesmo em falha.

### ✅ Testes
- **1481/1481 testes passam** no suite completo.
- 6 testes novos para `createSimpleIssue`: sucesso, labels/assignee, assignee null/"" vazio, propagação de erro, cleanup tmp (sucesso e falha).
- 7 testes novos para `--open-issue`: dry-run P0, dry-run P2, P0 cria issue, `surface` não cria, dedup (skipped) não cria, falha vira AVISO, sem flag não cria.
- Cobertura boa: caminhos feliz, erro, borda (sev, dedup, dry-run).

### ⚠️ Warn (não bloqueante)

**`--force --open-issue` com slug existente cria issue duplicada potencial:**
Quando `--force` e slug já existe, `result` é `'forced'` (não `'skipped'`), então `fileResult.result !== 'skipped'` é `true` e uma nova issue é criada no GitHub. Se o usuário re-executar o mesmo comando, cria outra issue. O playbook não endereçou este caso explicitamente. Como `--force` é decisão explícita do usuário, e o cenário é raro (re-executar com `--force --open-issue` exatamente o mesmo slug), é um warn, não um error. Se quiser endereçar no futuro: comparar `result === 'appended'` (só cria issue quando é um append genuinamente novo, não quando é overwrite forçado).

### ✅ Aderência ao playbook
- Arquivo `issue-create.mjs` criado exatamente como spec (com a adição do seam `_sh`, que é uma melhoria).
- `issue.mjs` consumiu a extração preservando lógica externa.
- `flaw.mjs` implementou `--open-issue` conforme spec (P0/P1, após lock, dry-run com aviso, nota nos details).
- Testes criados para ambos os novos módulos.
- `wiring: make/issue ainda importa e exporta run` (issue-search.test.mjs:50-53) continua verde — prova que a extração não quebrou o módulo.

---

## Verdict

**`approve`**

A implementação está correta, bem testada (1481/1481 passando), segue a arquitetura DRY do playbook, e o desvio de `mock.module()` para seams de injeção é uma melhoria legítima (padrão já estabelecido no repo, mais explícito e portável). O warn sobre `--force --open-issue` é uma observação para future-proofing, não um bloqueio.

---

## Fixes necessários

Nenhum fix bloqueante. Se o time quiser endereçar o warn no futuro:
- Mudar `fileResult.result !== 'skipped'` para `fileResult.result === 'appended'` (ou `=== 'appended' || === 'forced'` se quiser manter o comportamento atual explicitamente). Documentar a decisão.
