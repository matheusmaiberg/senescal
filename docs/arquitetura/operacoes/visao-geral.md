# Operações — visão geral

> **Entry-point da pasta de operações.** Leia este documento para entender o que
> esta pasta contém — e, principalmente, o que ela **não** contém.
>
> **Público-alvo:** o **humano** que opera o prismanage (seja coordenando
> agentes, abrindo um PR, recuperando de um conflito, decidindo quando escalar).
> Não é documentação de contrato para agentes nem especificação de
> implementação — é documentação descritiva de "como funciona na prática".

---

## 1. O que é esta pasta

`docs/arquitetura/operacoes/` reúne documentos **descritivos** sobre o
funcionamento do sistema de coordenação **pelo lado de quem o opera**. Cada
documento responde a uma pergunta do tipo:

- "Como funciona o ciclo de uma task, do meu ponto de vista?"
- "Qual a diferença entre os papéis de agente e quando cada um entra?"
- "O que acontece quando rodo N agentes em paralelo?"
- "O que eu faço quando algo dá errado?"

A pasta **complementa** — não duplica — o resto de `docs/arquitetura/`:

| Pasta | Pergunta que responde | Viés |
|---|---|---|
| `principios/` | "Quais invariantes eu nunca quebro?" | Regra |
| `camadas/` | "Onde fica o que eu quero mudar?" | Geografia do código |
| `sistemas/` | "Como o componente X é construído?" | Engenharia |
| `contratos/` | "Qual o formato exato que o código espera?" | Contrato |
| **`operacoes/`** | **"Como eu uso/entendo/opero isso?"** | **Operação** |

Se você está escrevendo um doc sobre **como um componente é construído por
dentro**, ele vai em `sistemas/`. Se está escrevendo sobre **como o usuário
vive o fluxo**, ele vai em `operacoes/`.

---

## 2. Como esta pasta se organiza

Cada arquivo é um **tópico operacional** independente. Não há sub-pastas — se
um tópico crescer a ponto de precisar de subdivisão, ele vira uma pasta com
seu próprio `visao-geral.md` (espelhando o padrão do resto de
`docs/arquitetura/`).

A ordem de leitura sugerida é: comece pelos tópicos que correspondem ao que
você está fazendo agora. Não há pré-requisitos rígidos entre os docs desta
pasta — mas todos assumem que você leu a
[`visao-geral.md`](../visao-geral.md) da arquitetura primeiro.

---

## 3. Tópicos (índice vivo)

Os docs abaixo são **placeholders** — cada um será escrito e validado em
discussão separada. A ordem numérica reflete uma progressão sugerida de
leitura, não uma dependência.

| # | Tópico | Arquivo | Status | O que responde |
|---|---|---|---|---|
| 1 | Ciclo de vida de uma task | `ciclo-de-vida.md` | ✅ preenchido | O que o usuário vê e decide, da necessidade ao merge + cleanup |
| 2 | Papéis de agente | `papeis.md` | ✅ preenchido | Orquestrador, implementor, revisor, planner, test-author, analista + humano — quem entra quando |
| 3 | Modelo de isolamento | `isolamento.md` | ✅ preenchido | Quando worktree vs dir principal; o que pode e o que não pode |
| 4 | Gates e hooks | `gates-e-hooks.md` | ✅ preenchido | O que trava o que, por quê, e como desbloquear |
| 5 | Recuperação de erros | `recuperacao.md` | ✅ preenchido | O que fazer quando algo dá errado (conflito, PR dobrado, agente órfão) |

A lista é **viva** — novos tópicos entram aqui conforme surgem demandas
reais. A regra para adicionar um tópico: ele precisa responder a uma
pergunta que um **usuário humano** se faz antes, durante ou depois de
operar o sistema. Perguntas de agente ("qual o formato do packet?") vão
para `contratos/` ou `sistemas/`, não para cá.

---

## 4. Convenção de escrita

Cada documento desta pasta segue o mesmo formato-base:

1. **Cabeçalho com público e pergunta** — quem deve ler e que dúvida o
   doc resolve (espelhando o blockquote de abertura deste arquivo).
2. **Fluxo ou decisão em linguagem natural** — descrições, não listas de
   comandos. Se o doc vira tutorial passo-a-passo de CLI, ele está no
   lugar errado (provavelmente é um `how-to`, não operação).
3. **Exemplos concretos** — cenários reais, não hipotéticos. Se não há
   exemplo real ainda, o doc ainda não está maduro o suficiente para
   ser escrito.
4. **Links cruzados** — cada doc aponta para os outros docs de
   `operacoes/` quando o tópico se relaciona, e para `sistemas/` ou
   `contratos/` quando há detalhe técnico correspondente.

---

## 5. O que esta pasta NÃO é

- **Não é tutorial.** Não ensina a apertar botões — explica o que os
  botões fazem.
- **Não é runbook de agente.** Agentes têm seus próprios contracts em
  `.claude/agents/` e em `docs/arquitetura/contratos/`. Esta pasta é
  para o humano.
- **Não é spec de implementação.** Não descreve como construir nada —
  descreve como o que já existe se comporta quando operado.
- **Não é índice de comandos.** A referência de comandos é
  `prismanage list` (executável) e os `--help` de cada subcommand.

---

## 6. Como esta pasta cresce

Um novo doc entra aqui quando:

1. Um humano faz uma pergunta recorrente sobre operação que os docs
   atuais não respondem.
2. A pergunta é sobre **o fluxo ou a decisão**, não sobre o código por
   trás.
3. Discute-se o rascunho **antes** de escrever a versão final — esta
   pasta é construída em diálogo, não em commits solitários.

O processo recomendado: abrir a discussão com o tópico em mente, validar
o escopo do doc, escrever o rascunho, revisar em conjunto, commitar.
Daí o "vamos bem devagar" — cada doc merece sua própria conversa.
