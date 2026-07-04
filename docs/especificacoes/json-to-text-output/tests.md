---
feature: "json-to-text-output"
type: tests
title: "Json To Text Output — Testes"
updated: "2026-07-04" # YYYY-MM-DD (última edição)
created: "2026-07-04" # YYYY-MM-DD (não muda)
aliases: ["json-to-text-output-tests"]
cssclasses: [spec, spec-tests]
tags: [spec, tests]
---

# Testes — Json To Text Output

**Referências:** [prd.md](prd.md) · [ears.md](ears.md) · [tasks.md](tasks.md)

## Estratégia

Predomina **teste de unidade sobre `render.mjs`** (funções puras: objeto →
string) + **snapshot** determinístico (com `PRISMANAGE_NO_TIMING=1`), mais um
**teste de integração** que roda o bin e valida que um **parser de referência**
extrai status/message/fix_hint. A garantia central do épico é: "a IA consegue
extrair status/erro/dica do texto tão bem quanto do JSON" — provamos isso com um
parser de referência versionado nos testes (regex simples), não com opinião.

O runner segue em Node `node --test` (mesma infra de `packages/cli/test/`).

## Parser de referência (contrato-como-teste)

Um helper de teste que, dado o stdout, retorna `{ status, message, details[],
fix_hint, next_command, open_questions[], extras{} }`:
- `status`: 1ª palavra ∈ `{OK,AVISO,ERRO}` (regex `^(OK|AVISO|ERRO)\b`).
- `message`: entre `— ` e ` (` da 1ª linha.
- `details`: linhas `^· (?!\S+: )` (detalhe livre).
- `extras`: linhas `^· (\S+): (.+)$` (chave: valor).
- `fix_hint`: linha `^fix: `.
- `next_command`: linha `^→ `.
- `open_questions`: linhas `^\? `.
Cada requisito EARS de contrato é validado passando por este parser.

## Cobertura por requisito

| Requisito | Tipo | Arquivo de teste | Status |
|---|---|---|---|
| JTT-001,002 | unit/snapshot | `test/render.test.mjs` | `[ ]` |
| JTT-003 | unit | `test/render.test.mjs` | `[ ]` |
| JTT-004 | unit | `test/render.test.mjs` | `[ ]` |
| JTT-005 | unit | `test/render.test.mjs` | `[ ]` |
| JTT-006 | unit | `test/render.test.mjs` | `[ ]` |
| JTT-007 | unit | `test/render.test.mjs` (extras `signal.isMain`, `pr_number`) | `[ ]` |
| JTT-008 | unit | `test/render.test.mjs` (dry-run tag) | `[ ]` |
| JTT-010,011 | integração | `test/render-channels.test.mjs` (stdout vs stderr) | `[ ]` |
| JTT-012 | unit | `test/render.test.mjs` (tty=false ⇒ sem ANSI) | `[ ]` |
| JTT-013,014 | snapshot | `test/render.test.mjs` (`PRISMANAGE_NO_TIMING`) | `[ ]` |
| JTT-020,021 | snapshot | `test/render-check.test.mjs` | `[ ]` |
| JTT-030,031 | unit | `test/render.test.mjs` (sem `JSON.stringify` no bin; funções exportadas) | `[ ]` |
| JTT-041,042 | integração | `test/json-noop.test.mjs` (`--json` ⇒ texto + aviso stderr, sem crash) | `[ ]` |
| JTT-043 | unit | `test/prismanage.test.mjs` (parser após remoção) | `[ ]` |
| JTT-050 | integração | consumidores importam `runPlugin` (sem `JSON.parse` de stdout) | `[ ]` |
| JTT-051 | lint/grep | teste que garante 0 `--json` em prompts (exceto gh/wrangler) | `[ ]` |

## Comandos

```bash
# Todos os testes do CLI
node --test packages/cli/test/

# Snapshot determinístico
PRISMANAGE_NO_TIMING=1 node --test packages/cli/test/render.test.mjs

# Integração ponta-a-ponta (parser de referência sobre a saída real)
node packages/cli/bin/prismanage.mjs docs check conventions | node scripts/parse-contract.mjs
```

## Fora de escopo (explícito)
- Saída ANSI em TTY interativo — validada só o suficiente para garantir que some
  em pipe; a estética colorida em terminal não é contrato.
- `gh --json` / `wrangler --json` — transporte de terceiros, não testado aqui.

## Gaps conhecidos
- [ ] Snapshot por domínio (Fase 3) — só domínios representativos na Fase 1/2.
- [ ] Teste de re-materialização (`setup run claude`) em repo consumidor real.
