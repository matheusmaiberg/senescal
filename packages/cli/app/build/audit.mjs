#!/usr/bin/env node
/**
 * Auditoria Técnica Completa
 *
 * Verifica links, SEO, widgets e consistência dos dados em build-time.
 * Saída: console colorido + relatório JSON em scripts/build/audit-report.json
 *
 * Uso: node scripts/build/audit.mjs
 */
import { readFileSync, writeFileSync } from "fs";
import { join, dirname } from "path";
import { fileURLToPath } from "url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = join(__dirname, "../../../app");
const DATA_DIR = join(ROOT, "src/data");
const REPORT_PATH = join(__dirname, "audit-report.json");

const CATEGORIES = [
  "praias", "trilhas", "atracoes", "passeios",
  "pousadas", "restaurantes", "morros", "vilas", "ilhas", "trapiches",
];

const ALL_HANDLES = new Set();
const PUBLISHED_HANDLES = new Set();
const HANDLE_TO_CATEGORY = new Map();

/* ─── UTILS ─── */
function loadEntities() {
  const all = [];
  for (const cat of CATEGORIES) {
    const file = join(DATA_DIR, `${cat}.json`);
    try {
      const list = JSON.parse(readFileSync(file, "utf-8"));
      for (const item of list) {
        ALL_HANDLES.add(item.handle);
        HANDLE_TO_CATEGORY.set(item.handle, item.category);
        if (item.status === "published") {
          PUBLISHED_HANDLES.add(item.handle);
        }
        all.push({ ...item, _category: cat });
      }
    } catch (e) {
      console.error(`❌ Erro ao ler ${cat}.json: ${e.message}`);
    }
  }
  return all;
}

function checkLink(handle, field, source) {
  if (!handle) return null;
  const exists = ALL_HANDLES.has(handle);
  const published = PUBLISHED_HANDLES.has(handle);
  if (!exists) {
    return { type: "broken", source, field, handle, message: `Entidade não existe` };
  }
  if (!published) {
    return { type: "draft", source, field, handle, message: `Entidade existe mas não está publicada` };
  }
  return null;
}

function checkUrl(url, field, source) {
  if (!url) return null;
  // URLs internas
  if (url.startsWith("/")) {
    // Verifica se é uma imagem conhecida ou rota
    if (url.startsWith("/images/")) return null;
    return { type: "internal_url", source, field, url, message: `URL interna não verificável automaticamente` };
  }
  // URLs externas básicas
  try {
    new URL(url);
    return null;
  } catch {
    return { type: "invalid_url", source, field, url, message: `URL inválida` };
  }
}

/* ─── AUDITORS ─── */
function auditLinks(entity) {
  const issues = [];
  const source = `${entity.category}:${entity.handle}`;

  const linkFields = [
    "nearbyAttractions",
    "nearbyBeaches",
    "nearbyRestaurants",
    "nearbyPousadas",
    "vilas",
    "morros",
    "ilhasVizinhas",
    "trapiches",
    "tours",
  ];

  for (const field of linkFields) {
    const arr = entity[field];
    if (!Array.isArray(arr)) continue;
    for (const handle of arr) {
      const issue = checkLink(handle, field, source);
      if (issue) issues.push(issue);
    }
  }

  // URLs externas
  const urlFields = ["image", "googleMapsUrl", "bookingComUrl", "gpxUrl", "mapEmbed"];
  for (const field of urlFields) {
    const issue = checkUrl(entity[field], field, source);
    if (issue) issues.push(issue);
  }

  // Gallery
  if (Array.isArray(entity.gallery)) {
    for (const img of entity.gallery) {
      const issue = checkUrl(img, "gallery", source);
      if (issue) issues.push(issue);
    }
  }

  return issues;
}

function auditSEO(entity) {
  const issues = [];
  const source = `${entity.category}:${entity.handle}`;

  if (!entity.seo) {
    issues.push({ type: "missing_seo", source, message: "Campo 'seo' não definido" });
    return issues;
  }

  if (!entity.seo.metaTitle) {
    issues.push({ type: "missing_metaTitle", source, message: "seo.metaTitle vazio" });
  }
  if (!entity.seo.metaDescription) {
    issues.push({ type: "missing_metaDescription", source, message: "seo.metaDescription vazio" });
  }
  if (!entity.seo.keywords || entity.seo.keywords.length === 0) {
    issues.push({ type: "missing_keywords", source, message: "seo.keywords vazio" });
  }

  // Tamanhos recomendados
  if (entity.seo.metaTitle && entity.seo.metaTitle.length > 60) {
    issues.push({ type: "metaTitle_long", source, message: `metaTitle ${entity.seo.metaTitle.length} chars (max 60)` });
  }
  if (entity.seo.metaDescription && entity.seo.metaDescription.length > 160) {
    issues.push({ type: "metaDescription_long", source, message: `metaDescription ${entity.seo.metaDescription.length} chars (max 160)` });
  }

  // Schema.org
  if (!entity.schemaOrg) {
    issues.push({ type: "missing_schemaOrg", source, message: "schemaOrg não definido" });
  }

  return issues;
}

function auditProvider(entity) {
  const issues = [];
  const source = `${entity.category}:${entity.handle}`;
  const p = entity.provider;
  if (!p) return issues;

  if (p.commission && !p.phone) {
    issues.push({ type: "provider_no_phone", source, message: "Provider tem comissão mas sem telefone" });
  }
  if (p.phone && !/^\d{10,13}$/.test(p.phone.replace(/\D/g, ""))) {
    issues.push({ type: "provider_invalid_phone", source, message: `Telefone inválido: ${p.phone}` });
  }
  if (p.commission && !p.whatsappMessage) {
    issues.push({ type: "provider_no_message", source, message: "Provider tem comissão mas sem whatsappMessage" });
  }

  return issues;
}

function auditContent(entity) {
  const issues = [];
  const source = `${entity.category}:${entity.handle}`;

  if (!entity.description || entity.description.length < 100) {
    issues.push({ type: "description_short", source, message: `Descrição muito curta (${entity.description?.length ?? 0} chars)` });
  }
  if (!entity.highlights || entity.highlights.length === 0) {
    issues.push({ type: "missing_highlights", source, message: "Sem highlights" });
  }
  if (!entity.tips || entity.tips.length === 0) {
    issues.push({ type: "missing_tips", source, message: "Sem tips" });
  }
  if (!entity.image) {
    issues.push({ type: "missing_image", source, message: "Sem imagem principal" });
  }

  return issues;
}

/* ─── MAIN ─── */
async function main() {
  console.log("🔍 Auditoria Técnica Completa\n");

  const entities = loadEntities();
  const published = entities.filter((e) => e.status === "published");

  console.log(`Entidades: ${entities.length} total | ${published.length} publicadas\n`);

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
    const linkIssues = auditLinks(entity);
    const seoIssues = auditSEO(entity);
    const providerIssues = auditProvider(entity);
    const contentIssues = auditContent(entity);

    const all = [...linkIssues, ...seoIssues, ...providerIssues, ...contentIssues];
    report.issues.push(...all);

    // Stats
    report.stats.links.broken += linkIssues.filter((i) => i.type === "broken").length;
    report.stats.links.draft += linkIssues.filter((i) => i.type === "draft").length;
    report.stats.links.warning += linkIssues.filter((i) => i.type === "internal_url" || i.type === "invalid_url").length;
    if (linkIssues.length === 0) report.stats.links.ok++;

    if (seoIssues.length === 0) report.stats.seo.ok++;
    else report.stats.seo.issues += seoIssues.length;

    if (providerIssues.length === 0) report.stats.provider.ok++;
    else report.stats.provider.issues += providerIssues.length;

    if (contentIssues.length === 0) report.stats.content.ok++;
    else report.stats.content.issues += contentIssues.length;
  }

  // Saída colorida
  const totalIssues = report.issues.length;
  const brokenLinks = report.stats.links.broken;
  const draftLinks = report.stats.links.draft;
  const seoIssues = report.stats.seo.issues;
  const providerIssues = report.stats.provider.issues;
  const contentIssues = report.stats.content.issues;

  console.log("📊 Resumo");
  console.log("━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━");
  console.log(`Links:      ${report.stats.links.ok} OK | ${brokenLinks} quebrados | ${draftLinks} draft | ${report.stats.links.warning} avisos`);
  console.log(`SEO:        ${report.stats.seo.ok} OK | ${seoIssues} problemas`);
  console.log(`Providers:  ${report.stats.provider.ok} OK | ${providerIssues} problemas`);
  console.log(`Conteúdo:   ${report.stats.content.ok} OK | ${contentIssues} problemas`);
  console.log(`━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━`);
  console.log(`Total:      ${totalIssues} issue${totalIssues === 1 ? "" : "s"}\n`);

  if (totalIssues > 0) {
    // Agrupa por tipo
    const byType = {};
    for (const issue of report.issues) {
      byType[issue.type] = (byType[issue.type] || 0) + 1;
    }
    console.log("📋 Issues por tipo:");
    for (const [type, count] of Object.entries(byType).sort((a, b) => b[1] - a[1])) {
      console.log(`   ${type}: ${count}`);
    }
    console.log();

    // Mostra broken links
    const broken = report.issues.filter((i) => i.type === "broken");
    if (broken.length > 0) {
      console.log("🔗 Links quebrados:");
      for (const b of broken) {
        console.log(`   ❌ ${b.source} → ${b.field}:${b.handle} (${b.message})`);
      }
      console.log();
    }

    // Mostra draft links
    const drafts = report.issues.filter((i) => i.type === "draft");
    if (drafts.length > 0) {
      console.log("📝 Links para entidades em draft:");
      for (const d of drafts) {
        console.log(`   ⚠️  ${d.source} → ${d.field}:${d.handle}`);
      }
      console.log();
    }
  }

  writeFileSync(REPORT_PATH, JSON.stringify(report, null, 2));
  console.log(`📄 Relatório salvo: ${REPORT_PATH}`);

  process.exit(totalIssues > 0 ? 1 : 0);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
