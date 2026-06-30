/**
 * LLMs Factory — gera llms.txt e llms-full.txt
 *
 * Pura: recebe dados, retorna strings. Sem I/O.
 */

/**
 * @param {Object} opts
 * @param {Array} opts.entities — lista de entidades publicadas { title, handle, category, subtitle? }
 * @param {Array} opts.blogPosts — lista de posts { slug, title? }
 * @param {Object} opts.site — { name, url, description }
 * @returns {string}
 */
export function generateLLMsTxt({ entities = [], blogPosts = [], site } = {}) {
  const lines = [
    `# ${site.name}`,
    ``,
    `> ${site.description}`,
    ``,
    `## Resources`,
    ``,
    `- Home: ${site.url}/`,
    `- Guia Completo: ${site.url}/guia-completo`,
    `- Experiencias: ${site.url}/experiencias`,
    `- O que fazer: ${site.url}/o-que-fazer`,
    ``,
    `### Entities`,
    ``,
  ];

  for (const entity of entities) {
    const url = `${site.url}/${entity.category}/${entity.handle}`;
    lines.push(`- [${entity.title}](${url}) — ${entity.subtitle || entity.category}`);
  }

  lines.push('');
  lines.push('### Blog Posts');
  lines.push('');

  for (const post of blogPosts) {
    lines.push(`- [${post.title || post.slug}](${site.url}/blog/${post.slug})`);
  }

  lines.push('');
  lines.push('---');
  lines.push('');
  lines.push(`Generated: ${new Date().toISOString()}`);
  lines.push(`Total entities: ${entities.length}`);

  return lines.join('\n');
}

/**
 * @param {Object} opts
 * @param {Array} opts.entities
 * @param {Array} opts.blogPosts — { slug, title?, content? }
 * @param {Object} opts.site
 * @returns {string}
 */
export function generateLLMsFullTxt({ entities = [], blogPosts = [], site } = {}) {
  const sections = [`# ${site.name}\n`, site.description, ''];

  sections.push('## Entities\n');
  for (const entity of entities) {
    sections.push(`### ${entity.title}`);
    sections.push(`Category: ${entity.category}`);
    sections.push(`URL: ${site.url}/${entity.category}/${entity.handle}`);
    if (entity.subtitle) sections.push(`Subtitle: ${entity.subtitle}`);
    if (entity.description) sections.push(`Description: ${entity.description}`);
    if (entity.highlights?.length) sections.push(`Highlights: ${entity.highlights.join('; ')}`);
    if (entity.tips?.length) sections.push(`Tips: ${entity.tips.join('; ')}`);
    sections.push('');
  }

  sections.push('## Blog Posts\n');
  for (const post of blogPosts) {
    sections.push(`### ${post.title || post.slug}`);
    if (post.content) {
      sections.push(post.content.replace(/---[\s\S]*?---/, '').trim());
    }
    sections.push('');
  }

  sections.push('---');
  sections.push(`Generated: ${new Date().toISOString()}`);
  return sections.join('\n');
}
