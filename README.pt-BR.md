# Senescal

> A camada de controle que falta entre você, sua IA e o GitHub.

---

## Em uma frase

**Senescal é uma secretária particular para quem programa com ajuda de inteligência artificial.**

Ele organiza o contexto do seu projeto, previne erros da IA e automatiza o fluxo de trabalho — para que você programe mais e corrija menos.

---

## O problema que resolve

### 1. A IA erra muito quando não conhece o projeto

Você contrata uma funcionária superinteligente (a IA), mas não conta as regras da empresa. Ela chuta:

- Usa padrão de código errado
- Cria arquivos no lugar errado
- Esquece regras do projeto
- Sobe código quebrado sem perceber

**Resultado:** você passa mais tempo corrigindo a IA do que programando.

### 2. Múltiplas sessões viram caos

Trabalhar com 2 ou 3 janelas de IA ao mesmo tempo é como ter 3 funcionários que não se falam:

- Cada um precisa da mesma explicação do zero
- Um pode apagar o que o outro acabou de fazer
- Você perde o rastro do que cada um está fazendo

### 3. GitHub vira bagunça

Issues sem ordem, branches esquecidas, PRs sem revisão, milestones abandonados. O projeto cresce, o controle não.

---

## A solução

Senescal cria **documentos de contexto** (specs, regras, configurações) que a IA lê automaticamente. É como dar um manual da empresa para a funcionária nova — ela acerta de primeira.

Além disso, ele:

- **Interface Web Integrada (Workspace)** — Um painel visual centralizado para navegar por toda a documentação e utilizar agentes IA para compreender regras de negócios e arquitetura.
- **Isola cada sessão de IA** em seu próprio espaço de trabalho, evitando conflitos
- **Valida automaticamente** código, textos, links e imagens antes de publicar
- **Automatiza o fluxo GitHub** — cria issue, branch, PR, revisão e merge em comandos de uma linha
- **Controla custo** — define qual modelo de IA usar para planejar (barato), executar (médio) ou revisar (premium)

---

## Quanto tempo economiza

| Situação do dia a dia | Sem Senescal | Com Senescal | Economia |
|---|---|---|---|
| Passar contexto do projeto para a IA | 15-20 minutos | 0 (lê automaticamente) | **15-20 min** |
| Corrigir código que a IA fez errado | 30-60 minutos | Quase zero | **30-60 min** |
| Criar issue, branch e PR no GitHub | 10-15 minutos | 1 comando | **10-15 min** |
| Verificar se links/imagens estão certos | 15-20 minutos | 1 comando | **15-20 min** |
| Resolver conflito entre 2 sessões de IA | 20-40 minutos | Prevenido automaticamente | **20-40 min** |
| Descobrir bug que a IA introduziu depois | 1-2 horas | Prevenido pelas validações | **1-2 h** |

**Em um dia de trabalho intenso:** economia de **3 a 6 horas**.

**Em uma semana:** economia de **15 a 30 horas**.

---

## Como funciona

Senescal é um **assistente de linha de comando** com 102 comandos organizados em 9 áreas. Tudo funciona com 3 palavras:

```
senescal <área> <ação> <tarefa>
```

| Área | O que cuida | Exemplo de comando |
|---|---|---|
| **agent** | Suas sessões de IA (as 3 janelas) | `senescal agent sync start` — cria espaço isolado para uma nova sessão |
| **github** | Issues, branches, PRs, milestones | `senescal github sync pr` — cria PR e move card no board |
| **content** | Textos, posts, imagens, links | `senescal content check frontmatter` — verifica se posts estão completos |
| **build** | Construção do site/blog | `senescal build run full` — constrói tudo de uma vez |
| **docs** | Documentação e especificações | `senescal docs make spec` — cria esqueleto de nova especificação |
| **setup** | Configuração e diagnósticos | `senescal setup check env` — verifica se tudo está configurado |
| **release** | Lançar novas versões | `senescal release run publish` — testa, gera changelog e publica |
| **wrangler** | Publicação na nuvem (Cloudflare) | `senescal wrangler sync deploy` — sobe site para produção |
| **tools** | Ferramentas diversas | `senescal tools check plugins` — verifica se tudo funciona |

---

## Exemplo real: o fluxo de uma feature

### Antes (sem Senescal)

1. Abre GitHub, procura a tarefa → **5 min**
2. Cria branch manualmente → **3 min**
3. Explica para a IA o contexto do projeto → **15 min**
4. Programa... a IA erra, corrige → **30 min**
5. Faz commit, push, cria PR manualmente → **10 min**
6. Move card no board manualmente → **2 min**
7. Verifica se não quebrou nada → **10 min**

**Total: 1h15min** — e ainda pode ter bugs escondidos.

### Depois (com Senescal)

1. `senescal github sync start "feat: minha feature"` → cria issue, branch e espaço isolado → **1 min**
2. Programa... a IA acerta de primeira porque leu as specs → **0 min de correção**
3. `senescal github sync pr "feat: minha feature"` → cria PR e move card → **1 min**
4. `senescal content check images-size` → valida antes de publicar → **1 min**
5. `senescal github sync done` → merge, deleta branch, move para Done → **1 min**

**Total: 5 minutos de comandos + tempo de programação.**

---

## Para quem é

Senescal foi feito para **desenvolvedores solo ou pequenos times** que:

- Usam IA (Claude, GPT, etc.) para programar
- Gerenciam múltiplos repositórios no GitHub
- Perdem tempo corrigindo erros da IA ou organizando GitHub
- Querem mais produtividade sem contratar mais gente

---

## Instalação

```bash
pnpm add -g @matheusmaiberg/senescal   # ou: npm install -g @matheusmaiberg/senescal (o pacote no npm chama `@matheusmaiberg/senescal`; o comando continua `senescal`)
```

Ou, para desenvolvimento (o monorepo usa **pnpm**):

```bash
git clone https://github.com/matheusmaiberg/senescal.git
cd senescal && pnpm install
cd packages/cli && pnpm link --global
```

---

## Extensão VS Code

Também disponível como extensão visual para o VS Code e Cursor:

- [Visual Studio Marketplace](https://marketplace.visualstudio.com/items?itemName=matheusmaiberg.senescal)
- [OpenVSX Registry](https://open-vsx.org/extension/matheusmaiberg/senescal) (para Cursor)

---

## Documentação técnica

- [CLI — README técnico](packages/cli/README.md)
- [VS Code — README técnico](packages/vscode/README.md)
- [Changelog](packages/cli/CHANGELOG.md)

---

## Licença

MIT — veja [LICENSE](LICENSE) para detalhes.

---

> **Senescal** — menos tempo organizando, mais tempo criando.
