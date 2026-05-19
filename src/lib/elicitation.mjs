/**
 * lib/elicitation.mjs — Catálogo programático de métodos de elicitação
 *
 * Fiel ao documento: docs/ferramentas/metodos-de-elicitacao.md
 * Nomes e descrições devem ser idênticos ao documento de referência.
 *
 * Uso:
 *   import { getHint, listByCategory, pickForContext } from '#lib/elicitation'
 */

/**
 * Catálogo completo de métodos de elicitação.
 * Cada método: nome curto (para hint rápida), descrição (para hint longa),
 * categoria, e quando usar (contextos).
 */
export const METHODS = {
  // ── Métodos Reflexivos Principais ──
  'expandir-contrair': {
    short: 'Expandir ou Contrair para o Público',
    long: 'Perguntar se deve "expandir" (adicionar detalhes, elaborar) ou "contrair" (simplificar, esclarecer). Identificar o público-alvo específico se relevante. Adequar a complexidade e profundidade do conteúdo de acordo.',
    category: 'reflexivo',
    contexts: ['revisao', 'documentacao', 'comunicacao'],
  },
  'raciocinio-passo-a-passo': {
    short: 'Explicar o Raciocínio (CoT Passo a Passo)',
    long: 'Percorrer o processo de pensamento passo a passo. Revelar premissas subjacentes e pontos de decisão. Mostrar como as conclusões foram alcançadas a partir da perspectiva do papel atual.',
    category: 'reflexivo',
    contexts: ['analise', 'debug', 'arquitetura'],
  },
  'criticar-refinar': {
    short: 'Criticar e Refinar',
    long: 'Revisar a saída em busca de falhas, inconsistências ou áreas de melhoria. Identificar fraquezas específicas a partir da expertise do papel. Sugerir versão refinada refletindo o conhecimento do domínio.',
    category: 'reflexivo',
    contexts: ['revisao', 'code-review', 'qa'],
  },

  // ── Métodos de Análise Estrutural ──
  'fluxo-logico': {
    short: 'Analisar Fluxo Lógico e Dependências',
    long: 'Examinar a estrutura do conteúdo para progressão lógica. Verificar consistência e coerência internas. Identificar e validar dependências entre elementos. Confirmar ordenação e sequenciamento eficazes.',
    category: 'estrutural',
    contexts: ['arquitetura', 'analise', 'code-review'],
  },
  'alinhamento-objetivos': {
    short: 'Avaliar Alinhamento com Objetivos Gerais',
    long: 'Avaliar a contribuição do conteúdo para os objetivos declarados. Identificar quaisquer desalinhamentos ou lacunas. Interpretar o alinhamento a partir da perspectiva do papel específico. Sugerir ajustes para melhor atender aos objetivos.',
    category: 'estrutural',
    contexts: ['planejamento', 'priorizacao', 'revisao'],
  },

  // ── Métodos de Risco e Desafio ──
  'identificar-riscos': {
    short: 'Identificar Riscos Potenciais e Problemas Imprevistos',
    long: 'Fazer brainstorm de riscos potenciais a partir da expertise do papel. Identificar casos extremos ou cenários negligenciados. Antecipar consequências não intencionais. Destacar desafios de implementação.',
    category: 'risco',
    contexts: ['risco', 'arquitetura', 'planejamento'],
  },
  'advogado-diabo': {
    short: 'Desafiar a partir de Perspectiva Crítica',
    long: 'Adotar postura crítica sobre o conteúdo atual. Fazer o papel de advogado do diabo a partir do ponto de vista especificado. Argumentar contra a proposta destacando fraquezas. Aplicar princípios YAGNI quando apropriado (redução de escopo).',
    category: 'risco',
    contexts: ['revisao', 'code-review', 'priorizacao'],
  },

  // ── Métodos de Exploração Criativa ──
  'arvore-pensamentos': {
    short: 'Mergulho Profundo em Árvore de Pensamentos',
    long: 'Dividir o problema em "pensamentos" ou passos intermediários discretos. Explorar múltiplos caminhos de raciocínio simultaneamente. Usar autoavaliação para classificar cada caminho como "certo", "provável" ou "impossível". Aplicar algoritmos de busca (BFS/DFS) para encontrar caminhos de solução ótimos.',
    category: 'exploracao',
    contexts: ['arquitetura', 'analise', 'debug'],
  },
  'retrospectiva-20-20': {
    short: 'Retrospectiva 20/20: A Reflexão "Se Ao Menos..."',
    long: 'Imaginar cenário retrospectivo baseado no conteúdo atual. Identificar o único insight "se ao menos tivéssemos sabido/feito X...". Descrever consequências imaginadas de forma humorística ou dramática. Extrair aprendizados acionáveis para o contexto atual.',
    category: 'exploracao',
    contexts: ['revisao', 'pos-mortem', 'aprendizado'],
  },

  // ── Métodos de Colaboração Multi-Persona ──
  'perspectiva-equipe-agil': {
    short: 'Mudança de Perspectiva da Equipe Ágil',
    long: 'Rotacionar através de diferentes pontos de vista dos membros da equipe Scrum: Product Owner (valor do usuário e impacto nos negócios), Scrum Master (fluxo do processo e dinâmica da equipe), Desenvolvedor (implementação técnica e complexidade), QA (cenários de teste e preocupações de qualidade).',
    category: 'colaboracao',
    contexts: ['revisao', 'planejamento', 'equipe'],
  },
  'mesa-redonda': {
    short: 'Mesa Redonda de Stakeholders',
    long: 'Convocar reunião virtual com múltiplas personas. Cada persona contribui com perspectiva única sobre o conteúdo. Identificar conflitos e sinergias entre pontos de vista. Sintetizar insights em recomendações acionáveis.',
    category: 'colaboracao',
    contexts: ['planejamento', 'requisitos', 'stakeholders'],
  },
  'meta-prompting': {
    short: 'Análise de Meta-Prompting',
    long: 'Dar um passo atrás para analisar a estrutura e lógica da abordagem atual. Questionar o formato e metodologia sendo usados. Sugerir frameworks ou modelos mentais alternativos. Otimizar o processo de elicitação em si.',
    category: 'colaboracao',
    contexts: ['processo', 'melhoria-continua', 'revisao'],
  },

  // ── Técnicas Avançadas de 2025 ──
  'validacao-autoconsistencia': {
    short: 'Validação de Autoconsistência',
    long: 'Gerar múltiplos caminhos de raciocínio para o mesmo problema. Comparar consistência entre diferentes abordagens. Identificar a solução mais confiável e robusta. Destacar áreas onde as abordagens divergem e por quê.',
    category: 'avancado',
    contexts: ['analise', 'arquitetura', 'validacao'],
  },
  'rewoo': {
    short: 'ReWOO (Raciocínio Sem Observação)',
    long: 'Separar raciocínio paramétrico de ações baseadas em ferramentas. Criar plano de raciocínio sem dependências externas. Identificar o que pode ser resolvido através de raciocínio puro. Otimizar para eficiência e uso reduzido de tokens.',
    category: 'avancado',
    contexts: ['planejamento', 'arquitetura', 'eficiencia'],
  },
  'hibrido-persona-padrao': {
    short: 'Híbrido Persona-Padrão',
    long: 'Combinar expertise de papel específico com padrão de elicitação. Exemplos: Arquiteto + Análise de Risco (avaliação profunda de risco técnico), Especialista UX + Jornada do Usuário (crítica da experiência de ponta a ponta), PM + Análise de Stakeholder (revisão de impacto multi-perspectiva).',
    category: 'avancado',
    contexts: ['arquitetura', 'revisao', 'equipe'],
  },
  'colaboracao-emergente': {
    short: 'Descoberta de Colaboração Emergente',
    long: 'Permitir que múltiplas perspectivas surjam naturalmente. Identificar insights inesperados das interações de personas. Explorar combinações novas de pontos de vista. Capturar descobertas serendipitosas do pensamento multi-agente.',
    category: 'avancado',
    contexts: ['brainstorm', 'inovacao', 'equipe'],
  },

  // ── Métodos de Elicitação Baseados em Jogos ──
  'time-vermelho-vs-azul': {
    short: 'Time Vermelho vs Time Azul',
    long: 'Time Vermelho ataca a proposta, encontrando vulnerabilidades. Time Azul defende e fortalece a abordagem. Análise competitiva revela pontos cegos. Resulta em soluções mais robustas e testadas em batalha.',
    category: 'jogo',
    contexts: ['revisao', 'seguranca', 'arquitetura'],
  },
  'torneio-inovacao': {
    short: 'Torneio de Inovação',
    long: 'Colocar múltiplas abordagens alternativas umas contra as outras. Pontuar cada abordagem através de diferentes critérios. Avaliação crowd-source de diferentes personas. Identificar combinação vencedora de recursos.',
    category: 'jogo',
    contexts: ['inovacao', 'decisao', 'planejamento'],
  },
  'sala-escape': {
    short: 'Desafio da Sala de Escape',
    long: 'Apresentar conteúdo como restrições para trabalhar dentro. Encontrar soluções criativas dentro de limitações apertadas. Identificar abordagem mínima viável. Descobrir soluções alternativas e otimizações inovadoras.',
    category: 'jogo',
    contexts: ['inovacao', 'limitacao', 'mvp'],
  },

  // ── Controle de Processo ──
  'prosseguir': {
    short: 'Prosseguir / Sem Ações Adicionais',
    long: 'Reconhecer escolha de finalizar trabalho atual. Aceitar saída como está ou mover para próximo passo. Preparar para continuar sem elicitação adicional.',
    category: 'controle',
    contexts: ['processo', 'encerramento'],
  },

  // ── Métodos de Aprendizado ──
  'meta-pensamento': {
    short: 'Aplicação de Meta-Pensamento Estruturado',
    long: 'Reaplicar a pergunta sob ótica metacognitiva para revelar a real intenção. Reformular em camadas (definição, prática, transferência) com objetivos claros. Usar o ciclo META-Loop (Mapear, Examinar, Testar, Ajustar) para estruturar raciocínio. Gerar exercício progressivo + rubrica simples de autoavaliação para fixar aprendizado.',
    category: 'aprendizado',
    contexts: ['aprendizado', 'processo', 'melhoria'],
  },
};

// ── helpers ──────────────────────────────────────────────────────────────────

export function listByCategory(category) {
  return Object.entries(METHODS)
    .filter(([, m]) => m.category === category)
    .map(([key, m]) => ({ key, ...m }));
}

export function listByContext(context) {
  return Object.entries(METHODS)
    .filter(([, m]) => m.contexts.includes(context))
    .map(([key, m]) => ({ key, ...m }));
}

export function getShortHint(keys) {
  const arr = Array.isArray(keys) ? keys : [keys];
  const names = arr.map(k => METHODS[k]?.short).filter(Boolean);
  if (names.length === 0) return '';
  return `💡 Elicitação: ${names.join(' | ')}`;
}

export function getLongHint(keys) {
  const arr = Array.isArray(keys) ? keys : [keys];
  return arr
    .map(k => {
      const m = METHODS[k];
      if (!m) return null;
      return `  💡 ${m.short} — ${m.long}`;
    })
    .filter(Boolean);
}

export function pickForContext(context, opts = {}) {
  const { mode = 'short', limit = 3 } = opts;
  const matches = listByContext(context);
  const picked = matches.slice(0, limit).map(m => m.key);
  if (mode === 'long') return getLongHint(picked);
  return getShortHint(picked);
}

export function listCategories() {
  return [...new Set(Object.values(METHODS).map(m => m.category))];
}

export function listContexts() {
  const ctxs = new Set();
  for (const m of Object.values(METHODS)) {
    for (const c of m.contexts) ctxs.add(c);
  }
  return [...ctxs];
}
