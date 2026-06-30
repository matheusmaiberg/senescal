<!-- pnpm-note -->
> **Gerenciador de pacotes: use pnpm** (nao use npm/yarn). pnpm economiza espaco em disco via store global com hardlinks.

# Prismanage

<p align="center">
  <img src="icon.png" width="160" height="160" alt="Prisma Logo">
</p>

<p align="center">
  <strong>Gerenciamento profissional de especificaÃ§Ãµes, agentes e configuraÃ§Ãµes para Claude Code</strong>
</p>

<p align="center">
  <a href="https://marketplace.visualstudio.com/items?itemName=matheusmaiberg.prismanage"><img src="https://img.shields.io/visual-studio-marketplace/v/matheusmaiberg.prismanage?color=blue&label=VS%20Code%20Marketplace" alt="Version"></a>
  <a href="https://marketplace.visualstudio.com/items?itemName=matheusmaiberg.prismanage"><img src="https://img.shields.io/visual-studio-marketplace/i/matheusmaiberg.prismanage?color=success" alt="Installs"></a>
  <a href="https://github.com/matheusmaiberg/prismanage.ai"><img src="https://img.shields.io/github/license/matheusmaiberg/prismanage.ai" alt="License"></a>
</p>

---

## ðŸ“– Sobre

**Prismanage** Ã© uma extensÃ£o VSCode profissional que oferece ferramentas completas para gerenciar especificaÃ§Ãµes, agentes customizados, steering e configuraÃ§Ãµes do Claude Code.

Desenvolvida com foco em produtividade e organizaÃ§Ã£o, a extensÃ£o inclui 20 agentes especializados em portuguÃªs, sistema de internacionalizaÃ§Ã£o completo e interface intuitiva.

### âœ¨ Features Principais

- ðŸ¤– **20 Agentes Customizados**: Agentes especializados em portuguÃªs para todas as etapas do desenvolvimento
- ðŸŒ **i18n Completo**: Interface em portuguÃªs e inglÃªs com detecÃ§Ã£o automÃ¡tica
- ðŸ“‹ **GestÃ£o de EspecificaÃ§Ãµes**: Crie, edite e organize specs com comandos dedicados
- ðŸŽ¯ **Steering AvanÃ§ado**: Configure direcionamento personalizado para o Claude
- âš¡ **Sync AutomÃ¡tico**: File watchers mantÃªm tudo sincronizado
- ðŸŽ¨ **Interface Moderna**: Views dedicadas para cada funcionalidade

---

## ðŸš€ InstalaÃ§Ã£o

### Via Marketplace (Recomendado)

1. Abra o VSCode
2. Acesse Extensions (Ctrl/Cmd + Shift + X)
3. Busque por "Prismanage"
4. Clique em "Install"

### Via VSIX

```bash
code --install-extension prismanage-0.0.1.vsix
```

---

## ðŸ“š Como Usar

### Agentes Prisma

A extensÃ£o inclui 20 agentes especializados que sÃ£o automaticamente copiados para `.claude/agents/prismanage/` ao abrir um workspace:

- **analista**: Cria e refina documentos de requisitos usando formato EARS
- **arquiteto**: Documenta arquitetura tÃ©cnica automaticamente
- **auditor**: Auditoria profunda de especificaÃ§Ãµes
- **avaliador-riscos**: AnÃ¡lise de riscos tÃ©cnicos e de negÃ³cio
- **configurador**: Inicializa projetos com padrÃµes de alta qualidade
- **conformista**: Verifica conformidade com regras e padrÃµes
- **decisor**: Orquestrador de quality gates
- **designer**: Cria documentos de design tÃ©cnico
- **documentador**: Gera documentaÃ§Ã£o estruturada
- **elicitador**: AnÃ¡lise de alinhamento automÃ¡tica
- **idealizador**: Facilita brainstorming sistematizado
- **implementador**: Implementa cÃ³digo funcional
- **juiz**: Avalia e seleciona melhor versÃ£o entre candidatos
- **meta**: Meta-agente para otimizaÃ§Ã£o
- **planejador**: DecompÃµe design em tarefas
- **prisma**: Orquestrador principal do sistema
- **regulador**: ValidaÃ§Ã£o e enforcement de padrÃµes
- **revisor**: RevisÃ£o profissional de cÃ³digo
- **testador**: GeraÃ§Ã£o automÃ¡tica de testes
- **testador-specs**: Cria documentos e cÃ³digo de teste

### Comandos DisponÃ­veis

Acesse via Command Palette (Ctrl/Cmd + Shift + P):

#### EspecificaÃ§Ãµes

- `Prisma: Create New Spec` - Criar nova especificaÃ§Ã£o
- `Prisma: New Spec with Agents` - Criar spec com agentes
- `Prisma: Delete Spec` - Excluir especificaÃ§Ã£o
- `Prisma: Refresh Specs` - Atualizar lista

#### Steering

- `Prisma: Create Custom Steering` - Criar direcionamento personalizado
- `Prisma: Init Steering` - Inicializar direcionamento
- `Prisma: Refine Steering` - Refinar direcionamento
- `Prisma: Delete Steering` - Excluir direcionamento

#### Agentes

- `Prisma: Refresh Agents` - Atualizar lista de agentes

#### ConfiguraÃ§Ãµes

- `Prisma: Prisma Settings` - Abrir configuraÃ§Ãµes
- `Prisma: Check for Updates` - Verificar atualizaÃ§Ãµes
- `Prisma: Prisma Help` - Abrir documentaÃ§Ã£o

### Views na Sidebar

A extensÃ£o adiciona uma seÃ§Ã£o "PRISMA" na sidebar com:

- **EspecificaÃ§Ãµes**: Visualize e gerencie suas specs
- **Agentes**: Navegue pelos agentes disponÃ­veis
  - User Agents: Agentes globais para todos os projetos
  - Project Agents: Agentes especÃ­ficos do projeto
- **Direcionamento**: Configure steering rules
- **Hooks**: Gerencie hooks do Claude Code
- **Servidores MCP**: Configure servidores MCP
- **ConfiguraÃ§Ãµes**: Acesse configuraÃ§Ãµes rÃ¡pidas

---

## âš™ï¸ ConfiguraÃ§Ã£o

### Workspace Settings

```json
{
  "prisma.views.specs.visible": true,
  "prisma.views.agents.visible": true,
  "prisma.views.steering.visible": true,
  "prisma.views.hooks.visible": true,
  "prisma.views.mcpServers.visible": true,
  "prisma.views.settings.visible": false
}
```

### ConfiguraÃ§Ã£o YAML (Recomendado)

A partir da v1.0.0, Prisma suporta configuraÃ§Ã£o via arquivos YAML modulares em `.prismanage/configuracoes/prisma/`:

#### Arquivos de ConfiguraÃ§Ã£o

**caminhos.yaml** - Paths relativos ao workspace root
```yaml
paths:
  agents: .claude/agents/prismanage
  prompts: .claude/system-prompts
  commands: .claude/commands/prismanage
  templates: .claude/templates
  specs: .prismanage/projeto/especificacoes
  steering: .claude/steering
  settings: .claude/settings
```

**integracoes.yaml** - ConfiguraÃ§Ãµes de integraÃ§Ã£o com Claude
```yaml
claude:
  invocationMode: cli  # cli | extension
  cliPath: claude
  terminal:
    activationDelay: 800  # ms
```

**qualidade.yaml** - ConfiguraÃ§Ãµes de validaÃ§Ã£o
```yaml
validation:
  enabled: true
  strictMode: false
  logLevel: warn  # error | warn | info | debug
  showNotifications: true
```

#### PrecedÃªncia de ConfiguraÃ§Ã£o

1. **YAML** (`.prismanage/configuracoes/prisma/*.yaml`) - Prioridade mÃ¡xima
2. **JSON** (`.claude/settings/prismanage.settings.json`) - Fallback
3. **Defaults** - Valores padrÃ£o internos

#### SeguranÃ§a (ADR-001)

Todos os paths sÃ£o validados contra:
- âœ… Path traversal (`../../../etc/passwd`)
- âœ… Paths absolutos (`/etc/passwd`, `C:\Windows\System32`)
- âœ… ResoluÃ§Ã£o fora do workspace

Paths invÃ¡lidos sÃ£o automaticamente substituÃ­dos por defaults seguros.

### Migrando de JSON para YAML (v1.0 â†’ v1.1+)

Se vocÃª jÃ¡ usa Prisma v1.0 com configuraÃ§Ã£o JSON (`.claude/settings/prismanage.settings.json`), pode migrar gradualmente para YAML:

#### MigraÃ§Ã£o AutomÃ¡tica (Recomendado)

O Prisma detecta automaticamente configuraÃ§Ãµes YAML e usa-as com prioridade sobre JSON:

1. Crie `.prismanage/configuracoes/prisma/` na raiz do workspace
2. Copie os arquivos YAML default da extensÃ£o (aparecerÃ£o automaticamente na primeira execuÃ§Ã£o)
3. Edite os YAMLs conforme necessÃ¡rio
4. Mantenha o JSON como backup (fallback automÃ¡tico)

#### MigraÃ§Ã£o Manual

**De JSON:**
```json
{
  "paths": {
    "specs": ".prismanage/projeto/especificacoes",
    "steering": ".claude/steering",
    "settings": ".claude/settings"
  },
  "claude": {
    "invocationMode": "cli",
    "cliPath": "claude"
  }
}
```

**Para YAML:**

**caminhos.yaml:**
```yaml
paths:
  agents: .claude/agents/prismanage
  prompts: .claude/system-prompts
  commands: .claude/commands/prismanage
  templates: .claude/templates
  specs: .prismanage/projeto/especificacoes  # â† Copiado do JSON
  steering: .claude/steering              # â† Copiado do JSON
  settings: .claude/settings              # â† Copiado do JSON
```

**integracoes.yaml:**
```yaml
claude:
  invocationMode: cli  # â† Copiado do JSON
  cliPath: claude      # â† Copiado do JSON
  terminal:
    activationDelay: 800
```

**qualidade.yaml:**
```yaml
validation:
  enabled: true
  strictMode: false
  logLevel: warn
  showNotifications: true
```

#### Compatibilidade

- âœ… **Backward compatible**: JSON continua funcionando
- âœ… **Gradual migration**: Migre um campo por vez
- âœ… **Fallback automÃ¡tico**: YAML â†’ JSON â†’ defaults
- âœ… **No breaking changes**: ExtensÃ£o funciona com ou sem YAML

#### VerificaÃ§Ã£o

Para verificar que YAML estÃ¡ sendo usado:

1. Abra DevTools do VSCode (Help â†’ Toggle Developer Tools)
2. Console deve mostrar: `[YamlConfigLoader] Loaded configs from YAML`
3. Se mostrar `[ConfigManager] Failed to load YAML configs`, estÃ¡ usando JSON

#### Troubleshooting

**YAML nÃ£o estÃ¡ sendo carregado:**
- Verifique sintaxe YAML (indentaÃ§Ã£o correta)
- Paths devem ser relativos ao workspace root
- NÃ£o use tabs, apenas espaÃ§os (2 espaÃ§os)

**Paths customizados nÃ£o funcionam:**
- Verifique validaÃ§Ã£o de seguranÃ§a (nÃ£o use `..` ou paths absolutos)
- Console mostra warnings se path for invÃ¡lido
- Path invÃ¡lido Ã© substituÃ­do por default automaticamente

### Estrutura de DiretÃ³rios

```
.claude/
â”œâ”€â”€ agents/
â”‚   â””â”€â”€ prismanage/       # 20 agentes customizados
â”œâ”€â”€ especificacoes/       # Specs (PT) ou specs/ (EN)
â”œâ”€â”€ system-prompts/       # Prompts de sistema
â”œâ”€â”€ commands/             # Comandos slash
â””â”€â”€ templates/            # Templates
```

---

## ðŸ› ï¸ Desenvolvimento

### Requisitos

- Node.js 20+
- VSCode 1.84.0+

### Setup

```bash
# Clone o repositÃ³rio
git clone https://github.com/matheusmaiberg/prismanage.ai.git
cd prisma

# Instale dependÃªncias
npm install

# Execute em modo dev
npm run watch

# Build produÃ§Ã£o
npm run package-web

# Gerar VSIX
npm run package
```

### Testes

```bash
# Executar testes
npm test

# Com cobertura
npm run test:coverage
```

---

## ðŸ“ Changelog

Veja [CHANGELOG.md](CHANGELOG.md) para histÃ³rico completo de versÃµes.

---

## ðŸ¤ Contribuindo

ContribuiÃ§Ãµes sÃ£o bem-vindas! Por favor:

1. FaÃ§a fork do projeto
2. Crie uma branch para sua feature (`git checkout -b feature/MinhaFeature`)
3. Commit suas mudanÃ§as (`git commit -m 'Add: Minha feature incrÃ­vel'`)
4. Push para a branch (`git push origin feature/MinhaFeature`)
5. Abra um Pull Request

---

## ðŸ“„ LicenÃ§a

Este projeto estÃ¡ sob a licenÃ§a MIT. Veja [LICENSE](LICENSE) para detalhes.

---

## ðŸ™ CrÃ©ditos

**Prismanage** - Inspirado em [Kiro for Claude Code](https://github.com/notdp/kiro-for-cc)

Desenvolvido com â¤ï¸ por [Matheus Maiberg](https://github.com/matheusmaiberg)

---

## ðŸ“¬ Suporte

- ðŸ› [Reportar Bug](https://github.com/matheusmaiberg/prismanage.ai/issues)
- ðŸ’¡ [Solicitar Feature](https://github.com/matheusmaiberg/prismanage.ai/issues)
- ðŸ“– [DocumentaÃ§Ã£o](https://github.com/matheusmaiberg/prismanage.ai#readme)

---

<p align="center">Made with âš¡ by Claude Code</p>
