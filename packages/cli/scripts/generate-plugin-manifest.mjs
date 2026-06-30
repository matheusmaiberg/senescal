#!/usr/bin/env node
/**
 * scripts/scripts/generate-plugin-manifest.mjs
 *
 * Gera o manifesto de metadados dos plugins do prismanage.
 * É executado em postinstall e pode ser rodado manualmente sempre que
 * novos plugins forem criados ou metadados forem alterados.
 *
 * Uso:
 *   node scripts/scripts/generate-plugin-manifest.mjs
 */

import fsPromises from 'node:fs/promises';
import nodePath from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const SCRIPTS_DIR = nodePath.resolve(__filename, '..', '..');
const MANIFEST_PATH = nodePath.join(SCRIPTS_DIR, '.plugin-manifest.json');

const { discoverAll } = await import(
  pathToFileURL(nodePath.join(SCRIPTS_DIR, 'src', '_engine', 'discover.mjs')).href
);

async function main() {
  const plugins = await discoverAll();

  const entries = await Promise.all(
    plugins.map(async (p) => {
      let mtimeMs = 0;
      try {
        const stat = await fsPromises.stat(p.pluginPath);
        mtimeMs = stat.mtimeMs;
      } catch {
        // best-effort
      }
      return {
        domain: p.domain,
        action: p.action,
        subcommand: p.subcommand,
        description: p.description,
        severity: p.severity,
        when: p.when,
        supports_dry_run: p.supports_dry_run,
        pluginPath: nodePath.relative(SCRIPTS_DIR, p.pluginPath).replace(/\\/g, '/'),
        mtimeMs,
        // Preserva o estado de erro de carga p/ que `--list --verbose` mostre a
        // causa mesmo com o manifesto cacheado (JSON omite os undefined dos sãos).
        load_error: p.load_error,
        load_error_message: p.load_error_message,
      };
    })
  );

  const manifest = {
    schema_version: 1,
    generated_at: new Date().toISOString(),
    plugins: entries,
  };

  await fsPromises.writeFile(MANIFEST_PATH, JSON.stringify(manifest, null, 2), 'utf-8');
  console.log(`Manifesto gerado: ${MANIFEST_PATH} (${entries.length} plugins)`);
}

main().catch((err) => {
  console.error('Falha ao gerar manifesto:', err.message);
  process.exitCode = 1;
});
