# Review c1 — PR #446 (issue #445)

**Verdict: approve** · revisor: pr-reviewer (inline — orquestrador assumiu o papel por indisponibilidade do classificador de subagentes nesta sessão) · ciclo 1

## Escopo verificado

Diff: `git -C worktrees/i445-migrar-identidade-hooks-registry diff origin/master...HEAD` — commit `d3618e5`, 3 arquivos, +65/−10:

- `.claude/hooks/conditions/session-identity.mjs`
- `.claude/hooks/rules/persona-guard.mjs`
- `.claude/hooks/rules/session-identity.mjs`

## Checklist contra o playbook

| Critério | Resultado |
|---|---|
| `normalizeCwdKey` única (DRY), mesma regra de `getCurrentSessionId` | ✓ |
| `resolvePersonaFromRegistry` fail-open (try/catch → null; main null → null; cwd vazio → null) | ✓ |
| Lookup por igualdade exata da chave normalizada (sem prefixo) | ✓ |
| `resolveSessionPersona(sessionId, cwd=null)` read-first + fallback legado intacto | ✓ |
| persona-guard passa `input.cwd`; lógica de deny/fail-open idêntica | ✓ |
| SessionStart read-first antes de `registerIdentity`; objeto completo via `personas[role]` | ✓ |
| Miss de `personaObj` → caminho legado (sem mudança) | ✓ |
| Mensagens atualizadas (registry consolidado + legado) | ✓ |
| Nenhum import de `packages/cli` nos hooks (self-contained) | ✓ |
| Nenhum write-path novo no registry (só `readFileSync`) | ✓ |
| Sem classe nova; funções puras | ✓ |

## Segurança

- O caminho do registry NÃO interpola `session_id` em shell (ao contrário do legado, que spawnSync com o id) — superfície de injeção menor que antes. `SESSION_ID_RE` segue protegendo o caminho legado.
- `cwd` é usado apenas como chave de objeto JSON — nunca em comando.

## Gates

- `node --check` ✓ nos 3 arquivos.
- Exercício real (orquestrador): SessionStart simulado com cwd do dir principal → "Otto Rios — Orquestração (role orquestrador, provider anthropic)... Registry: .prismanage/registry/agents.json"; `resolvePersonaFromRegistry` hit `orquestrador` / miss `null`. ✓
- `node --test`: 8 falhas **pré-existentes** na master pós-#442, comprovadas no dir principal sem o diff e registradas em `.prismanage/falhas.md` (`teste-contrato-rejeita-action-phase`, `testes-pre-existentes-falham-master-pos442`). Nenhuma falha nova atribuível ao diff (hooks não são cobertos pela suíte).

## Observações (não bloqueantes)

1. `resolvePersonaFromRegistry` lê o arquivo a cada invocação (Sem cache) — correto para hooks (processo curto por invocação), alinhado ao comentário do registry-helper.
2. O inventário da issue (itens B4–B8, C9–C11) permanece como follow-up — nenhuma linha fora dos 3 arquivos foi tocada, conforme seção Arquivos.

**Aprovado para merge** via `prismanage github sync done`.
