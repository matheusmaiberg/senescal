#!/usr/bin/env node
/**
 * Google Places Photo Factory — DETERMINÍSTICO
 *
 * Princípio: place_id vem do JSON (googlePlaceId). Não busca fuzzy.
 * Se place_id não estiver preenchido, a entidade é ignorada no fluxo padrão.
 * Modo --discover disponível para auxiliar no preenchimento manual.
 *
 * Fluxo determinístico:
 *   JSON.googlePlaceId → Place Details → photo_references → download
 *
 * Output:
 *   public/images/google/{handle}-{n}.webp  (converted from JPEG with sharp)
 *   public/images/google/manifest.json
 *
 * Requer: GOOGLE_PLACES_API_KEY env var
 */
import { readFileSync, writeFileSync, existsSync, mkdirSync, unlinkSync } from "fs";
import { join, dirname } from "path";
import { fileURLToPath } from "url";
import sharp from "sharp";

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = join(__dirname, "../../../app");
const OUT_DIR = join(ROOT, "public/images/google");
const DATA_DIR = join(ROOT, "src/data");
const MANIFEST_PATH = join(OUT_DIR, "manifest.json");

const API_KEY = process.env.GOOGLE_PLACES_API_KEY;
if (!API_KEY) {
  console.error("❌ GOOGLE_PLACES_API_KEY não definida");
  console.error("   Exporte: export GOOGLE_PLACES_API_KEY='sua-chave'");
  process.exit(1);
}

const DISCOVER_MODE = process.argv.includes("--discover");

/* ─── CONFIG ─── */
const MAX_PHOTOS_PER_ENTITY = 5;
const PHOTO_MAX_WIDTH = 1000;   // ← 1000px é suficiente para galeria web
const DELAY_MS = 150;
const WEBP_QUALITY = 75;        // ← 75: qualidade excelente, economia significativa
const CONCURRENCY = 6;
const BATCH_SIZE = 3;
const CATEGORIES = [
  "praias", "trilhas", "atracoes", "passeios",
  "pousadas", "restaurantes", "morros", "vilas", "ilhas", "trapiches",
];

/* ─── UTILS ─── */
function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** Limita quantas promises rodam simultaneamente */
function pLimit(concurrency) {
  const queue = [];
  let active = 0;
  return function run(fn) {
    return new Promise((resolve, reject) => {
      queue.push(async () => {
        active++;
        try {
          resolve(await fn());
        } catch (err) {
          reject(err);
        } finally {
          active--;
          if (queue.length > 0 && active < concurrency) {
            queue.shift()();
          }
        }
      });
      if (active < concurrency) {
        queue.shift()();
      }
    });
  };
}

function loadEntities() {
  const all = [];
  for (const cat of CATEGORIES) {
    const file = join(DATA_DIR, `${cat}.json`);
    if (!existsSync(file)) continue;
    const list = JSON.parse(readFileSync(file, "utf-8"));
    for (const item of list) {
      if (item.status === "published") {
        all.push({ ...item, _category: cat });
      }
    }
  }
  return all;
}

function buildSearchQuery(entity) {
  const name = entity.title || entity.nome || entity.name;
  const suffix = "Ilha do Mel Paraná";

  if (entity.category === "praia") return `${name} ${suffix}`;
  if (entity.category === "pousada") return `${name} ${suffix}`;
  if (entity.category === "restaurante") return `${name} ${suffix}`;
  if (entity.category === "morro") return `${name} ${suffix}`;
  if (entity.category === "ilha") return `${name} Baía de Paranaguá`;
  return `${name} Ilha do Mel`;
}

async function fetchJson(url, opts = {}) {
  const res = await fetch(url, opts);
  if (!res.ok) throw new Error(`HTTP ${res.status}: ${await res.text()}`);
  return res.json();
}

async function downloadPhoto(photoName, jpgPath, webpPath) {
  const url =
    `https://places.googleapis.com/v1/${photoName}/media` +
    `?maxHeightPx=${PHOTO_MAX_WIDTH}` +
    `&key=${API_KEY}`;

  const res = await fetch(url);
  if (!res.ok) {
    throw new Error(`Photo download failed: HTTP ${res.status}`);
  }
  const buffer = Buffer.from(await res.arrayBuffer());
  writeFileSync(jpgPath, buffer);

  // Convert to WebP: effort máximo para compressão ótima
  await sharp(jpgPath)
    .webp({ quality: WEBP_QUALITY, effort: 6 })
    .toFile(webpPath);

  // Remove original JPEG to save space
  unlinkSync(jpgPath);

  const webpStats = { size: buffer.length };
  try {
    const { size } = await import('fs').then(fs => fs.promises.stat(webpPath));
    webpStats.size = size;
  } catch { /* ignore */ }

  return webpStats.size;
}

/* ─── DISCOVERY (modo auxiliar) ─── */
async function findPlaceId(query) {
  const url = `https://places.googleapis.com/v1/places:searchText`;
  const data = await fetchJson(url, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-Goog-Api-Key": API_KEY,
      "X-Goog-FieldMask": "places.id,places.displayName,places.formattedAddress",
    },
    body: JSON.stringify({ textQuery: query }),
  });
  if (!data.places?.length) {
    return null;
  }
  return {
    placeId: data.places[0].id,
    name: data.places[0].displayName?.text,
    address: data.places[0].formattedAddress,
  };
}

async function getPhotos(placeId) {
  const url = `https://places.googleapis.com/v1/places/${placeId}`;
  const data = await fetchJson(url, {
    headers: {
      "X-Goog-Api-Key": API_KEY,
      "X-Goog-FieldMask": "photos",
    },
  });
  if (!data.photos) {
    return [];
  }
  return data.photos.slice(0, MAX_PHOTOS_PER_ENTITY);
}

/* ─── CONVERT EXISTING JPGs TO WEBP ─── */
async function convertExistingJpgs() {
  const files = await import('fs').then(fs => fs.promises.readdir(OUT_DIR));
  const jpgs = files.filter(f => f.endsWith('.jpg'));
  if (jpgs.length === 0) return;

  console.log(`🔄 Convertendo ${jpgs.length} JPEG(s) existente(s) para WebP...\n`);
  let converted = 0;
  let saved = 0;

  for (const jpgName of jpgs) {
    const webpName = jpgName.replace(/\.jpg$/, '.webp');
    const jpgPath = join(OUT_DIR, jpgName);
    const webpPath = join(OUT_DIR, webpName);

    if (existsSync(webpPath)) {
      unlinkSync(jpgPath);
      continue;
    }

    const jpgSize = (await import('fs').then(fs => fs.promises.stat(jpgPath))).size;
    await sharp(jpgPath)
      .webp({ quality: WEBP_QUALITY, effort: 6 })
      .toFile(webpPath);
    unlinkSync(jpgPath);
    const webpSize = (await import('fs').then(fs => fs.promises.stat(webpPath))).size;
    converted++;
    saved += jpgSize - webpSize;
    console.log(`   ✅ ${webpName} (${(jpgSize / 1024).toFixed(1)} KB → ${(webpSize / 1024).toFixed(1)} KB)`);
  }

  if (converted > 0) {
    console.log(`\n   ${converted} convertido(s), ${(saved / 1024 / 1024).toFixed(2)} MB economizado(s)\n`);
  }
}

/* ─── MAIN ─── */
async function main() {
  console.log("📸 Google Places Photo Factory");
  console.log(`   Modo: ${DISCOVER_MODE ? "DISCOVERY (busca place_id)" : "DETERMINÍSTICO (place_id do JSON)"}`);
  console.log("==============================\n");

  if (!existsSync(OUT_DIR)) {
    mkdirSync(OUT_DIR, { recursive: true });
  }

  await convertExistingJpgs();

  const entities = loadEntities();
  console.log(`Entidades publicadas: ${entities.length}\n`);

  const manifest = {
    generatedAt: new Date().toISOString(),
    mode: DISCOVER_MODE ? "discover" : "deterministic",
    apiKeyUsed: API_KEY.slice(0, 8) + "...",
    totalEntities: entities.length,
    photos: [],
    missingPlaceId: [],
    discovered: [],
    errors: [],
  };

  let totalDownloaded = 0;
  let totalBytes = 0;

  // Processa entidades em batches paralelos
  for (let batchStart = 0; batchStart < entities.length; batchStart += BATCH_SIZE) {
    const batch = entities.slice(batchStart, batchStart + BATCH_SIZE);
    await Promise.all(
      batch.map(async (entity, batchIdx) => {
        const globalIdx = batchStart + batchIdx + 1;
        const prefix = `[${globalIdx}/${entities.length}] ${entity.title || entity.handle}`;

        /* ─── DETERMINÍSTICO: place_id do JSON ─── */
        let placeId = entity.googlePlaceId;

        if (!placeId && !DISCOVER_MODE) {
          console.log(`${prefix}`);
          console.log(`   ⏭️  googlePlaceId não definido (adicione ao JSON para baixar fotos)`);
          manifest.missingPlaceId.push({
            handle: entity.handle,
            category: entity.category,
            title: entity.title,
            suggestion: buildSearchQuery(entity),
          });
          return;
        }

        console.log(`${prefix}`);

        /* ─── DISCOVERY: busca place_id se não existir ─── */
        if (!placeId && DISCOVER_MODE) {
          const query = buildSearchQuery(entity);
          console.log(`   🔍 Discovery: ${query}`);
          const found = await findPlaceId(query);
          if (!found) {
            console.log(`   ⚠️  Place não encontrado`);
            manifest.errors.push({ handle: entity.handle, reason: "place_not_found", query });
            return;
          }
          placeId = found.placeId;
          manifest.discovered.push({
            handle: entity.handle,
            title: entity.title,
            query,
            placeId,
            name: found.name,
            address: found.address,
          });
          console.log(`   💡 place_id descoberto: ${placeId} (${found.name})`);
        }

        if (!placeId) return;

        try {
          console.log(`   📍 Place ID: ${placeId}`);

          const photos = await getPhotos(placeId);
          if (!photos.length) {
            console.log(`   ⚠️  Sem fotos disponíveis`);
            manifest.errors.push({ handle: entity.handle, reason: "no_photos", placeId });
            return;
          }
          console.log(`   🖼️  Fotos encontradas: ${photos.length}`);

          const limit = pLimit(CONCURRENCY);

          const entityPhotos = await Promise.all(
            photos.map((photo, j) =>
              limit(async () => {
                const baseName = `${entity.handle}-${j + 1}`;
                const webpName = `${baseName}.webp`;
                const jpgName = `${baseName}.jpg`;
                const webpPath = join(OUT_DIR, webpName);
                const jpgPath = join(OUT_DIR, jpgName);

                if (existsSync(webpPath)) {
                  console.log(`   ⏭️  ${webpName} (cache)`);
                  return {
                    file: `/images/google/${webpName}`,
                    attribution: photo.authorAttributions?.[0]?.displayName || null,
                    width: photo.widthPx,
                    height: photo.heightPx,
                  };
                }

                const bytes = await downloadPhoto(photo.name, jpgPath, webpPath);
                totalBytes += bytes;
                totalDownloaded++;
                console.log(`   ✅ ${webpName} (${(bytes / 1024).toFixed(1)} KB)`);

                return {
                  file: `/images/google/${webpName}`,
                  attribution: photo.authorAttributions?.[0]?.displayName || null,
                  width: photo.widthPx,
                  height: photo.heightPx,
                };
              })
            )
          );

          manifest.photos.push({
            handle: entity.handle,
            category: entity.category,
            title: entity.title,
            placeId,
            count: entityPhotos.length,
            images: entityPhotos,
          });
        } catch (err) {
          console.log(`   ❌ Erro: ${err.message}`);
          manifest.errors.push({ handle: entity.handle, reason: "error", message: err.message });
        }
      })
    );

    if (batchStart + BATCH_SIZE < entities.length) {
      await sleep(DELAY_MS * 2);
    }
  }

  // Gera thumbs.json para uso em cards e hero
  const thumbs = {};
  for (const p of manifest.photos) {
    if (p.images.length > 0) {
      thumbs[p.handle] = p.images[0].file;
    }
  }
  writeFileSync(join(OUT_DIR, "thumbs.json"), JSON.stringify(thumbs, null, 2));

  writeFileSync(MANIFEST_PATH, JSON.stringify(manifest, null, 2));

  console.log("\n==============================");
  console.log("✅ Factory concluído!");
  console.log(`   Entidades: ${entities.length}`);
  console.log(`   Fotos baixadas: ${totalDownloaded}`);
  console.log(`   Total: ${(totalBytes / 1024 / 1024).toFixed(2)} MB`);
  console.log(`   Com fotos: ${manifest.photos.length}`);
  console.log(`   Sem place_id: ${manifest.missingPlaceId.length}`);
  if (DISCOVER_MODE) console.log(`   Descobertos: ${manifest.discovered.length}`);
  console.log(`   Erros: ${manifest.errors.length}`);
  console.log(`   Manifest: ${MANIFEST_PATH}`);

  if (manifest.missingPlaceId.length > 0 && !DISCOVER_MODE) {
    console.log("\n📋 Entidades sem googlePlaceId (adicione ao JSON):");
    for (const m of manifest.missingPlaceId) {
      console.log(`   - ${m.handle}: "${m.suggestion}"`);
    }
    console.log("\n   Para descobrir place_ids automaticamente, rode:");
    console.log("   GOOGLE_PLACES_API_KEY=xxx node scripts/build/google-photos-factory.mjs --discover");
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
