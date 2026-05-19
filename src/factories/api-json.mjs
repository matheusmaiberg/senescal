/**
 * API JSON Factory — estrutura dados para API pública
 *
 * Pura: recebe dados categorizados, retorna objeto. Sem I/O.
 */

/**
 * @param {Array} categories — [{ name: 'praias', data: [...] }, ...]
 * @returns {Object} — { praias: { count, data }, ..., all: { count, data } }
 */
export function generateApiJson(categories = []) {
  const result = {};
  const allPublished = [];

  for (const cat of categories) {
    const published = cat.data.filter((e) => e.status === 'published');
    result[cat.name] = {
      count: published.length,
      data: published,
    };
    allPublished.push(...published.map((e) => ({ ...e, category: cat.name })));
  }

  result.all = {
    count: allPublished.length,
    data: allPublished,
  };

  return result;
}
