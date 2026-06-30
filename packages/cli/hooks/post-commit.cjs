#!/usr/bin/env node
/**
 * Post-commit hook — verifica builds afetados pelos arquivos do commit
 *
 * Regras:
 *   - Se .mdx ou .tsx mudaram → prismanage build check schemas-jsonld
 *   - Se content/entities mudou → prismanage build check api-json
 *   - Se dist/ não existe → skip silencioso (build desatualizado é esperado)
 *   - Nunca bloqueia — sempre exit 0 (informativo apenas)
 */

const { spawnSync, execSync } = require("child_process");
const fs = require("fs");
const path = require("path");
const { defaultLogger: log } = require("./lib/logger.cjs");

const prismanage = path.join(__dirname, "../bin/prismanage.mjs");
const REPO_ROOT = path.resolve(__dirname, "../..");
const DIST_DIR = path.join(REPO_ROOT, "app", "dist");

function getChangedFiles() {
  try {
    return execSync("git diff HEAD~1 --name-only", { encoding: "utf-8", timeout: 5000 })
      .trim().split("\n").filter(Boolean);
  } catch {
    // Primeiro commit — sem parent
    try {
      return execSync("git show --name-only --format= HEAD", { encoding: "utf-8", timeout: 5000 })
        .trim().split("\n").filter(Boolean);
    } catch {
      return [];
    }
  }
}

function distExists() {
  try {
    fs.accessSync(path.join(DIST_DIR, "index.html"));
    return true;
  } catch {
    return false;
  }
}

function runCheck(domain, action, subcommand) {
  const result = spawnSync(
    "node",
    [prismanage, domain, action, subcommand, "--json"],
    { encoding: "utf-8", timeout: 20000 }
  );

  if (result.status !== 0 || !result.stdout.trim()) return;

  let data;
  try { data = JSON.parse(result.stdout); } catch { return; }

  const r = data.results?.[0];
  if (!r) return;

  if (r.ok) {
    log.success(`${domain} ${action} ${subcommand}: ok`);
  } else {
    log.warn(`${domain} ${action} ${subcommand}: ${r.message}`);
    const lines = (r.details || []).filter(Boolean).slice(0, 8);
    for (const line of lines) log.info(`  ${line}`);
    if (r.fix_hint) log.info(`  ℹ ${r.fix_hint}`);
  }
}

function main() {
  const changed = getChangedFiles();
  if (!changed.length) return;

  if (!distExists()) return; // dist/ desatualizado — checks de build não fazem sentido

  const hasMdxOrTsx = changed.some(f => f.endsWith(".mdx") || f.endsWith(".tsx") || f.endsWith(".ts"));
  const hasEntities = changed.some(f => f.includes("content/entities"));

  if (!hasMdxOrTsx && !hasEntities) return;

  log.info("");
  log.info("Post-commit — checando builds afetados...");

  if (hasMdxOrTsx) runCheck("build", "check", "schemas-jsonld");
  if (hasEntities) runCheck("build", "check", "api-json");

  log.info("  ℹ dist/ pode estar desatualizado — rode prismanage build run full se necessário");
  log.info("");
}

main();
process.exit(0);
