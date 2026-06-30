/**
 * Robots Factory — gera conteúdo de robots.txt
 *
 * Pura: recebe configurações, retorna string. Sem I/O.
 */

/**
 * @param {Object} opts
 * @param {string} opts.siteUrl
 * @param {string[]} opts.iaBots — bots de IA para explicitamente allow
 * @param {string[]} opts.disallow — rotas a bloquear (default: ['/admin/'])
 * @returns {string}
 */
export function generateRobotsTxt({ siteUrl, iaBots = [], disallow = ['/admin/'] } = {}) {
  const lines = [];

  // Allow all standard bots
  lines.push('User-agent: *');
  lines.push('Allow: /');
  for (const route of disallow) {
    lines.push(`Disallow: ${route}`);
  }
  lines.push('');

  // Explicitly allow IA bots
  for (const bot of iaBots) {
    lines.push(`User-agent: ${bot}`);
    lines.push('Allow: /');
    lines.push('');
  }

  // Sitemap
  lines.push(`Sitemap: ${siteUrl}/sitemap.xml`);

  return lines.join('\n');
}
