/**
 * Audit Factory — auditoria de dados
 *
 * Pura: recebe entidades e contexto, retorna relatório. Sem I/O.
 */

const LINK_FIELDS = [
  'nearbyAttractions',
  'nearbyBeaches',
  'nearbyRestaurants',
  'nearbyPousadas',
  'vilas',
  'morros',
  'ilhasVizinhas',
  'trapiches',
  'tours',
];

const URL_FIELDS = ['image', 'googleMapsUrl', 'bookingComUrl', 'gpxUrl', 'mapEmbed'];

function checkLink(handle, allHandles, publishedHandles) {
  if (!handle) return null;
  const exists = allHandles.has(handle);
  const published = publishedHandles.has(handle);
  if (!exists) {
    return { type: 'broken', handle, message: 'Entidade não existe' };
  }
  if (!published) {
    return { type: 'draft', handle, message: 'Entidade existe mas não está publicada' };
  }
  return null;
}

function checkUrl(url) {
  if (!url) return null;
  if (url.startsWith('/images/')) return null;
  if (url.startsWith('/')) {
    return { type: 'internal_url', url, message: 'URL interna não verificável automaticamente' };
  }
  try {
    new URL(url);
    return null;
  } catch {
    return { type: 'invalid_url', url, message: 'URL inválida' };
  }
}

export function auditLinks(entity, allHandles, publishedHandles) {
  const issues = [];
  const source = `${entity.category}:${entity.handle}`;

  for (const field of LINK_FIELDS) {
    const arr = entity[field];
    if (!Array.isArray(arr)) continue;
    for (const handle of arr) {
      const issue = checkLink(handle, allHandles, publishedHandles);
      if (issue) issues.push({ ...issue, field, source });
    }
  }

  for (const field of URL_FIELDS) {
    const issue = checkUrl(entity[field]);
    if (issue) issues.push({ ...issue, field, source });
  }

  if (Array.isArray(entity.gallery)) {
    for (const img of entity.gallery) {
      const issue = checkUrl(img);
      if (issue) issues.push({ ...issue, field: 'gallery', source });
    }
  }

  return issues;
}

export function auditSEO(entity) {
  const issues = [];
  const source = `${entity.category}:${entity.handle}`;

  if (!entity.seo) {
    issues.push({ type: 'missing_seo', source, message: "Campo 'seo' não definido" });
    return issues;
  }

  if (!entity.seo.metaTitle) {
    issues.push({ type: 'missing_metaTitle', source, message: 'seo.metaTitle vazio' });
  }
  if (!entity.seo.metaDescription) {
    issues.push({ type: 'missing_metaDescription', source, message: 'seo.metaDescription vazio' });
  }
  if (!entity.seo.keywords || entity.seo.keywords.length === 0) {
    issues.push({ type: 'missing_keywords', source, message: 'seo.keywords vazio' });
  }
  if (entity.seo.metaTitle && entity.seo.metaTitle.length > 60) {
    issues.push({ type: 'metaTitle_long', source, message: `metaTitle ${entity.seo.metaTitle.length} chars (max 60)` });
  }
  if (entity.seo.metaDescription && entity.seo.metaDescription.length > 160) {
    issues.push({ type: 'metaDescription_long', source, message: `metaDescription ${entity.seo.metaDescription.length} chars (max 160)` });
  }
  if (!entity.schemaOrg) {
    issues.push({ type: 'missing_schemaOrg', source, message: 'schemaOrg não definido' });
  }

  return issues;
}

export function auditProvider(entity) {
  const issues = [];
  const source = `${entity.category}:${entity.handle}`;
  const p = entity.provider;
  if (!p) return issues;

  if (p.commission && !p.phone) {
    issues.push({ type: 'provider_no_phone', source, message: 'Provider tem comissão mas sem telefone' });
  }
  if (p.phone && !/^\d{10,13}$/.test(p.phone.replace(/\D/g, ''))) {
    issues.push({ type: 'provider_invalid_phone', source, message: `Telefone inválido: ${p.phone}` });
  }
  if (p.commission && !p.whatsappMessage) {
    issues.push({ type: 'provider_no_message', source, message: 'Provider tem comissão mas sem whatsappMessage' });
  }

  return issues;
}

export function auditContent(entity) {
  const issues = [];
  const source = `${entity.category}:${entity.handle}`;

  if (!entity.description || entity.description.length < 100) {
    issues.push({ type: 'description_short', source, message: `Descrição muito curta (${entity.description?.length ?? 0} chars)` });
  }
  if (!entity.highlights || entity.highlights.length === 0) {
    issues.push({ type: 'missing_highlights', source, message: 'Sem highlights' });
  }
  if (!entity.tips || entity.tips.length === 0) {
    issues.push({ type: 'missing_tips', source, message: 'Sem tips' });
  }
  if (!entity.image) {
    issues.push({ type: 'missing_image', source, message: 'Sem imagem principal' });
  }

  return issues;
}

/**
 * @param {Array} entities — todas as entidades
 * @returns {Object} relatório completo
 */
export function generateAuditReport(entities) {
  const published = entities.filter((e) => e.status === 'published');
  const allHandles = new Set(entities.map((e) => e.handle));
  const publishedHandles = new Set(published.map((e) => e.handle));

  const report = {
    generatedAt: new Date().toISOString(),
    summary: { total: entities.length, published: published.length },
    stats: {
      links: { ok: 0, broken: 0, draft: 0, warning: 0 },
      seo: { ok: 0, issues: 0 },
      provider: { ok: 0, issues: 0 },
      content: { ok: 0, issues: 0 },
    },
    issues: [],
  };

  for (const entity of published) {
    const linkIssues = auditLinks(entity, allHandles, publishedHandles);
    const seoIssues = auditSEO(entity);
    const providerIssues = auditProvider(entity);
    const contentIssues = auditContent(entity);

    const all = [...linkIssues, ...seoIssues, ...providerIssues, ...contentIssues];
    report.issues.push(...all);

    report.stats.links.broken += linkIssues.filter((i) => i.type === 'broken').length;
    report.stats.links.draft += linkIssues.filter((i) => i.type === 'draft').length;
    report.stats.links.warning += linkIssues.filter((i) => i.type === 'internal_url' || i.type === 'invalid_url').length;
    if (linkIssues.length === 0) report.stats.links.ok++;

    if (seoIssues.length === 0) report.stats.seo.ok++;
    else report.stats.seo.issues += seoIssues.length;

    if (providerIssues.length === 0) report.stats.provider.ok++;
    else report.stats.provider.issues += providerIssues.length;

    if (contentIssues.length === 0) report.stats.content.ok++;
    else report.stats.content.issues += contentIssues.length;
  }

  return report;
}
