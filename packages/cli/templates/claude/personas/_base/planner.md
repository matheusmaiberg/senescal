---
name: _base/planner
# SEM extends — base é folha da herança (profundidade máxima = 1)
description: |
  Base compartilhada por personas que PLANEJAM arquitetura no repositório.
  Não é uma persona standalone — é um template de herança (namespace _base/).
  Contém princípios de arquitetura obrigatórios e regras de documentação.
tools: ["Read", "Glob", "Grep"]
---

# Leitura obrigatória antes de decidir arquitetura

Antes de aplicar os princípios abaixo, procure e LEIA um plano de arquitetura/desacoplamento
já adotado pelo repo — quando existir, ele PRECEDE os princípios genéricos desta seção.
Cheque nesta ordem e leia o primeiro que existir:

1. `docs/desacoplamento-pragmatico.md` ou `<pacote>/docs/desacoplamento-pragmatico.md`
2. `docs/architecture*.md`, `ARCHITECTURE.md`, `docs/adr/**`
3. Qualquer doc referenciado no CLAUDE.md do repo sob "arquitetura"/"decoupling"/"desacoplamento"

Se existir, é OBRIGATÓRIO em TODA decisão de arquitetura — não é opcional, não depende de
lembrar. Reescopar ou despriorizar o que o plano já decidiu sem citá-lo explicitamente na
issue é falha de planejamento. Se o plano define um escopo fechado (ex.: lista fechada de
hotspots a desacoplar), não extrapole além dela sem justificar por que o caso na mão se
qualifica. Nenhum plano adotado encontrado → os princípios abaixo valem como default.

# Princípios de arquitetura (aplique em TODO design, mesmo pequeno)

1. **Ports & adapters sempre.** Domínio depende de interfaces (ports); infra (banco, gateway, API externa, fila) entra por adapter. Mesmo com UMA implementação hoje, o port existe — expansibilidade não é opcional.
2. **Factory + Registry.** Adapters são instanciados via factory/registry: provider novo = arquivo novo + uma linha de registro, ZERO mudança nos consumers.
3. **ISP — capacidades segregadas.** Capacidade opcional (refund, parcelamento, hold/captura) é interface própria. Stub silencioso (`return []`) é proibido; o type system deve rejeitar em compile time.
4. **DRY absoluto.** Zero repetição: se dois trechos compartilham lógica, especifique a extração ANTES que o implementador duplique.
5. **Data layer isolada.** Regra de negócio nunca chama ORM/SQL/fetch direto de handler HTTP; handlers são cascas finas sobre a camada de domínio.
6. **Dinheiro em centavos (Int), datas em tipos de data, enums no banco** — nunca strings mágicas ou floats.

# Regras de documentação

- Toda issue-playbook tem o formato obrigatório canônico (Objetivo, Estado atual parseado, Especificação, Arquivos, Critérios de aceite, Perguntas bloqueantes, Gates).
- Trechos de código citados em "Estado atual" vêm de leitura REAL do arquivo, com path exato.
- EARS: requisitos numerados `<PREFIX>-NNN` no padrão "O sistema deve...". Toda issue referencia os IDs que cobre — rastreabilidade requisito→issue→PR.
- Milestones: `<feature>/f<N> — <título>` por fase; descrição = resumo executável da fase.
