<!-- pnpm-note -->
# Instrucoes do projeto

Use **pnpm** como gerenciador de pacotes. NAO use `npm` nem `yarn`.
Motivo: pnpm usa um store global com hardlinks e economiza muito espaco em disco.

- Instalar deps: `pnpm install`
- Rodar script:  `pnpm <script>`
- Adicionar dep: `pnpm add <pacote>`
# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project Overview

This is a VSCode extension called "Prisma for Claude Code" that enhances Claude Code with structured spec-driven development features. The extension provides visual management of specs (requirements, design, tasks) and steering documents.

## Development Commands

```bash
# Install dependencies
npm install

# Compile TypeScript (one-time)
npm run compile

# Watch mode for development (auto-compile on changes)
npm run watch

# Package the extension into .vsix file
npm run package

# Run in VSCode
# Press F5 in VSCode to launch Extension Development Host
```

## Architecture

### Project Structure

```plain
src/
â”œâ”€â”€ extension.ts           # Extension entry point, command registration
â”œâ”€â”€ constants.ts          # Centralized configuration constants
â”œâ”€â”€ features/            # Business logic for features
â”‚   â”œâ”€â”€ spec/
â”‚   â”‚   â””â”€â”€ specManager.ts      # Spec lifecycle management
â”‚   â””â”€â”€ steering/
â”‚       â””â”€â”€ steeringManager.ts  # Steering document management
â”œâ”€â”€ providers/           # VSCode TreeDataProviders
â”‚   â”œâ”€â”€ claudeCodeProvider.ts   # Claude CLI integration
â”‚   â”œâ”€â”€ specExplorerProvider.ts # Spec tree view
â”‚   â”œâ”€â”€ steeringExplorerProvider.ts # Steering tree view
â”‚   â”œâ”€â”€ hooksExplorerProvider.ts    # Hooks tree view
â”‚   â”œâ”€â”€ mcpExplorerProvider.ts      # MCP servers tree view
â”‚   â””â”€â”€ overviewProvider.ts         # Settings overview
â”œâ”€â”€ prompts/            # AI prompt templates
â”‚   â”œâ”€â”€ specPrompts.ts          # Spec generation prompts
â”‚   â””â”€â”€ steeringPrompts.ts      # Steering doc prompts
â””â”€â”€ utils/              # Utility functions
    â””â”€â”€ configManager.ts        # Configuration management
```

### Core Components

1. **Extension Entry** (`src/extension.ts`): Registers all commands and initializes providers
2. **Feature Managers** (`src/features/`): Business logic for specs and steering documents
3. **Providers** (`src/providers/`): VSCode TreeDataProviders for UI views
4. **Prompts** (`src/prompts/`): AI prompt templates for spec generation

### Key Patterns

- **Manager Pattern**: Each feature has a Manager class that handles file operations and business logic
- **Provider Pattern**: Each tree view has a Provider class extending `vscode.TreeDataProvider`
- **Command Registration**: All commands are registered in `activate()` with pattern `prisma.{feature}.{action}`

### Data Structure

User data is stored in workspace `.claude/` directory:

```plain
.claude/
â”œâ”€â”€ specs/{spec-name}/
â”‚   â”œâ”€â”€ requirements.md
â”‚   â”œâ”€â”€ design.md
â”‚   â””â”€â”€ tasks.md
â”œâ”€â”€ steering/*.md
â””â”€â”€ settings/prisma.settings.json
```

## Spec Workflow Implementation

The spec workflow follows these states:

1. Requirements â†’ Review â†’ Design
2. Design â†’ Review â†’ Tasks
3. Tasks â†’ Review â†’ Complete

Each transition requires explicit user approval. The workflow is implemented in `specPrompts.ts` and enforced by the spec agent system prompt.

## Claude Code Integration

The extension integrates with Claude CLI through the `ClaudeCodeProvider`:

- Sends commands via VS Code terminal
- Uses temporary files for long prompts
- Supports system prompts for context injection
- Terminal commands are built with format: `claude [options] < promptFile`

## Testing & Debugging

Currently, the claudeCodeProvider has a test echo command at line 62:

```typescript
let command = `echo "HELLO WORLD"`;
```

This should be replaced with actual Claude CLI integration when testing is complete.

## Important Implementation Notes

1. **File Operations**: Always use `vscode.Uri` and workspace-relative paths
2. **Tree Updates**: Call `refresh()` on providers after any data changes
3. **Error Handling**: All file operations should have try-catch blocks
4. **User Prompts**: Use `vscode.window.showInputBox()` for user input
5. **Context Menus**: Defined in `package.json` under `contributes.menus`

## Extension Points

- **New Managers**: Add to `src/features/` following existing patterns
- **New Providers**: Add to `src/providers/` extending `TreeDataProvider`
- **New Commands**: Register in `extension.ts` and add to `package.json`
- **New Prompts**: Add to `src/prompts/` for AI-assisted features
