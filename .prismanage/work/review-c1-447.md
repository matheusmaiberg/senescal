# Review c1 — #447 master-write-guard (PR #448)

**Verdict: approve**

Revisão do diff da branch `i447-master-write-guard-deny-writeedit-w` (1 commit, `5095174`, sobre `origin/master` `0d39b33`). Diff 100% aditivo: 565 inserções, 0 remoções, 7 arquivos — todos dentro da lista `criar:`/`alterar:` do playbook.

## Critérios de aceite (um a um)

1. **Gates — PASS.** `node --check` verde nos 5 arquivos; `cd packages/cli && node --test test/hooks-master-write-guard.test.mjs` → **20/20 pass, 0 fail**.
2. **Paridade — PASS.**
   - `rules/master-write-guard.mjs` live × template: byte-idênticos (`diff` vazio; mesmo blob `ca24521`).
   - `conditions/git-state.mjs` live × template: byte-idênticos (mesmo blob `5b40a30`).
   - `config.json`: delta `master-write-guard` byte-idêntico nos dois arquivos (verificado por diff das linhas `+`), JSON válido nos dois, divergência pré-existente preservada (decisão (c) respeitada — 0 linhas removidas em ambos os arquivos; nenhuma entrada existente reordenada/editada).
3. **Exercício real — PASS (rodei o engine live via `entry-points/run.mjs PreToolUse`, read-only):**
   - Write `docs/x.md` no dir principal (em `master`) → **deny** com mensagem específica ✅
   - Write em path da worktree isolada → silêncio (permite) ✅
   - Write `.prismanage/work/x.md` no dir principal → silêncio (permite) ✅
   - Write `.prismanageiro/x.md` no dir principal → **deny** (limite de segmento correto) ✅
   - Edit de arquivo já existente no dir principal → **deny** (não só criação) ✅
   - Read no dir principal → silêncio (rule não casa) ✅
   - Write fora do repo (`C:/Users/mathe/tmp/x.md`) → silêncio (permite) ✅
   - (Detached não exercitável localmente — dir principal está em `master`; caminho de código `branch === null → deny` verificado por leitura.)
4. **Fail-open — PASS.** `listWorktrees()` em try/catch → `[]`; `execute` retorna `null` antes de qualquer deny quando `entries` vazio; fora de qualquer worktree → `null`; runner também engole erro de regra por construção. Sem `throw` em nenhum caminho.
5. **Sem mudança de comportamento das rules existentes — PASS.** `matches` só casa Write/Edit/MultiEdit/NotebookEdit com path não-vazio; para Bash/Read retorna false e o pipeline segue intacto. Prioridade 85 entre `package-manager` (90) e `dirty-tree` (80), sem sombra sobre decisões de priority maior (persona-guard 200, issue-state-check 160, prismanage-lock 100).

## Arquitetura

- **Data layer isolada:** acesso a git via `conditions/git-state.mjs` (novo `listWorktrees()` adicionado ao final, sem tocar funções existentes); a rule não faz spawn próprio.
- **Hooks self-contained:** imports só `node:path` + módulos relativos do próprio hook (`conditions/git-state.mjs`, `actions/deny.mjs`). Nenhum import de `packages/cli`.
- **DRY:** sem duplicação nova relevante; `listWorktrees` é o parser completo do porcelain, `mainWorktreePath` mantém o regex mínimo (reescrita seria fora de escopo — playbook veda tocar funções existentes).
- **ISP / expansível:** `branches` e `exemptPrefixes` vêm do config da rule com defaults sensatos; `FILE_TOOL_FIELDS` centraliza o mapeamento ferramenta→campo.
- Sem rede, sem spawn do CLI prismanage, somente leitura de estado git. `spawnSync` com `shell: true, timeout: 5000` no mesmo padrão de `mainWorktreePath`.

## Revisão de bugs (lógica de prefixo, Windows, fail-open)

- **Prefixo mais longo:** `findContainingWorktree` compara com `rootSlash` (root + `/`), então `C:/repo2/x` não casa com `C:/repo`; entre main (`C:/repo`) e isolada (`C:/repo/worktrees/i1`) vence o mais longo. Testado unitariamente e condizente com o layout real (inclusive worktree aninhada `worktrees/docs-operacoes/worktrees/docs-operacoes` presente nesta máquina).
- **Normalização Windows:** backslash→slash + lowercase; `.trim()` absorve `\r` do CRLF no output do shell; teste `c:\REPO\docs\x.md` → main passa.
- **Segmento de isenção:** `.prismanage` exato isenta; `.prismanageiro/x.md` não isenta — testado unitariamente E ao vivo.
- **Branch não protegida no dir principal:** permite (escopo correto — `protected-branch` cobre os verbos git aí).

## Findings

Nenhum finding bloqueante (error) ou warn. Itens informativos, sem ação requerida:

- **[info]** `normPath` lowercases em qualquer SO; em Linux (case-sensitive) dois diretórios irmãos diferindo só por caixa poderiam colidir. Cenário teórico, irrelevante no uso real do repo; prescrito pelo conteúdo normativo do playbook.
- **[info]** O docblock aponta para `.claude/hooks/HOOKS-CHEATSHEET.md` (follow-up já registrado em falhas.md, conforme decisão de escopo do playbook).
- Divergência pré-existente dos `config.json` e falhas de testes pré-existentes conhecidas NÃO foram apontadas (flaws já registradas, decisão (c)).

Apto para merge.

🤖 Review gerado por pr-reviewer (ciclo 1)
