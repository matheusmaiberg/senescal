# Configuração dos Hooks

Este arquivo (`config.json`) define as rules habilitadas, prioridades e parâmetros.

## Overrides locais

Para customizar sem tocar neste arquivo (que pode ser sobrescrito no próximo
`prismanage setup run claude --overwrite`), crie `.prismanage/hooks-overrides.json`
(não commitado) no seu projeto:

```json
// .prismanage/hooks-overrides.json
{
  "rules": {
    "issue-state-check": { "enabled": false },
    "protected-branch": { "branches": ["main", "production"] },
    "prismanage-lock": { "priority": 150 }
  }
}
```

O `config-loader.mjs` carrega overrides deste arquivo se existir, com prioridade
sobre `config.json`.

## Rules customizadas

Para adicionar rules específicas do seu projeto (que não devem ser sobrescritas),
crie em `.claude/hooks/rules-custom/`. O runner carrega rules de múltiplos diretórios:

1. `.claude/hooks/rules-custom/` (prioridade alta, customizações do projeto)
2. `.claude/hooks/rules/` (padrão, provisionado)

Se uma rule com o mesmo `meta.name` existe em ambos, a de `rules-custom/` sobrescreve.

Ver documentação completa em `docs/arquitetura/sistemas/hooks.md` seções 9.5 e 9.6.
