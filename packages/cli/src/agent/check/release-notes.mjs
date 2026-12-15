/**
 * agent/check/release-notes.mjs — Compara a versão do agent instalado com a versão do
 * pacote senescal em execução; se divergente, retorna a seção do CHANGELOG.md relevante.
 *
 * Comando: senescal agent check release-notes [--json]
 */
import fsSync from 'node:fs';
import nodePath from 'node:path';
import { PACKAGE_ROOT } from '../../_engine/root.mjs';
import { frontmatterVersion } from '#lib/agent-versioning';
import { extractChangelogRange } from '../../release/lib/conventional.mjs';

export default {
  name: 'agent-check-release-notes',
  description: 'Compara versão do agent instalado x versão do pacote em execução; retorna trecho do CHANGELOG se divergente',
  severity: 'info',
  when: ['manual'],

  async run(ctx) {
    const { paths } = ctx;
    const pkgVersion = JSON.parse(fsSync.readFileSync(nodePath.join(PACKAGE_ROOT, 'package.json'), 'utf8')).version;

    // Referência: qualquer agent instalado com senescal_version no frontmatter
    // (senescal-orchestrator — nome real instalado por `setup run claude` hoje —
    // é o mais estável; sempre instalado se setup run claude já rodou). Máquinas
    // pré-rename têm o arquivo legado prismanage-orchestrator.md (com a chave
    // prismanage_version) — vale como referência antes de desistir da comparação.
    const agentsDir = nodePath.join(paths.root, '.claude', 'agents');
    const refPath = ['senescal-orchestrator.md', 'prismanage-orchestrator.md']
      .map((f) => nodePath.join(agentsDir, f))
      .find((p) => fsSync.existsSync(p));
    if (!refPath) {
      return { ok: true, message: 'Sem .claude/ instalado — nada a comparar', details: [] };
    }
    const installed = frontmatterVersion(fsSync.readFileSync(refPath, 'utf8'));
    if (!installed) {
      return {
        ok: true,
        message: `Sem versão legível em ${refPath}`,
        details: [`(rode "senescal setup run claude" para reinstalar os agents com a versão atual)`],
      };
    }
    if (installed.version === pkgVersion) {
      return { ok: true, message: `Atualizado (${pkgVersion})`, stale: false, details: [] };
    }

    const changelogPath = nodePath.join(PACKAGE_ROOT, 'CHANGELOG.md');
    const changelogExists = fsSync.existsSync(changelogPath);
    let section = null;
    if (changelogExists) {
      section = extractChangelogRange(fsSync.readFileSync(changelogPath, 'utf8'), installed.version, pkgVersion);
    }

    // section null tem duas causas distintas — não confundir o hint:
    // (a) o CHANGELOG.md nem está no pacote (setup run claude não o entrega);
    // (b) o arquivo existe, mas a seção da versão atual não está nele.
    let details;
    if (section) {
      details = section.split('\n').map((l) => l.replace(/\r$/, ''));
    } else if (!changelogExists) {
      details = [`(CHANGELOG.md não encontrado em ${PACKAGE_ROOT} — atualize/reinstale o pacote senescal)`];
    } else {
      details = [`(seção da versão ${pkgVersion} não encontrada no CHANGELOG.md em ${changelogPath} — atualize/reinstale o pacote senescal)`];
    }

    return {
      ok: true,
      message: `Nova versão disponível: ${installed.version} → ${pkgVersion}`,
      stale: true,
      installed_version: installed.version,
      current_version: pkgVersion,
      details,
    };
  },
};
