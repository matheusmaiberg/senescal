#!/usr/bin/env node
/**
 * Post-merge hook — modelo master-fixo (defesa-em-profundidade).
 *
 * QUANDO um `git merge`/`git pull` acontece no working dir PRINCIPAL, re-detacha
 * o dir principal no topo da branch de integração (libera o ref p/ merges de
 * agente sempre-ff). Best-effort: nunca bloqueia o merge (exit 0 sempre).
 *
 * Guard OBRIGATÓRIO baseado em process.cwd(): quando o merge acontece numa
 * worktree isolada (agente) ou na efêmera _integration (onde `agent sync merge`
 * roda `git merge --no-ff`), o hook NÃO age (MFX-003). Reusa `isWorktree` de
 * #lib/git (fonte única de parsing de worktree) via import() dinâmico — CJS não
 * faz require() de ESM, mas import() sim (mesmo padrão de pre-push.cjs, que já
 * faz import() dinâmico de list.mjs).
 *
 * PORQUÊ cwd-based e não delegado ao plugin: `agent sync merge` roda o
 * `git merge` com process.env herdado (inclui PRISMANAGE_ROOT -> MAIN). Se o
 * hook só spawnasse `agent sync detach`, o filho resolveria root=MAIN e
 * detacharia a main NO MEIO do merge em _integration. O guard por cwd corta
 * isso antes de qualquer spawn; o scrub de PRISMANAGE_ROOT é a segunda barreira.
 */
// Requires de topo também dentro de try/catch: se algum falhar (ex.: arquivo
// relocado no futuro), o processo sairia com exceção não capturada e stack
// trace cru ANTES do .finally(() => process.exit(0)) sequer ser anexado —
// ruído em TODO merge no dir principal, mesmo o hook sendo best-effort
// (review c1 do PR #265).
let spawnSync, path, pathToFileURL, log, prismanage;
try {
  ({ spawnSync } = require("child_process"));
  path = require("path");
  ({ pathToFileURL } = require("url"));
  ({ defaultLogger: log } = require("./lib/logger.cjs"));
  prismanage = path.join(__dirname, "../bin/prismanage.mjs");
} catch {
  process.exit(0); // best-effort: setup falhou -> não age, merge segue intocado
}

async function main() {
  let isWorktree;
  try {
    const gitModUrl = pathToFileURL(path.join(__dirname, "../src/lib/git.mjs")).href;
    const gitMod = await import(gitModUrl);
    isWorktree = gitMod.isWorktree;
  } catch {
    return; // best-effort: import falhou -> não age, merge segue intocado
  }
  if (typeof isWorktree !== "function") return;
  if (isWorktree(process.cwd())) return; // merge numa worktree/_integration -> silêncio (MFX-003)

  // Scrub de PRISMANAGE_ROOT: o filho resolve root a partir do cwd (a main),
  // imune a vazamento de env de um processo prismanage pai (ex.: agent sync merge).
  const env = { ...process.env };
  delete env.PRISMANAGE_ROOT;

  const result = spawnSync(
    "node",
    [prismanage, "agent", "sync", "detach", "--json"],
    { encoding: "utf-8", timeout: 20000, env }
  );
  if (result.status === 0 && result.stdout.trim()) {
    let data;
    try { data = JSON.parse(result.stdout); } catch { data = null; }
    const r = data?.results?.[0];
    if (r && r.ok && r.changed) log.info(`post-merge: ${r.message}`); // MFX-001
  }

  // #308: re-attach da worktree IDE no novo topo da integração (master).
  // Irmão do pre-merge-commit (que detachou antes do merge). Best-effort:
  // falha não bloqueia o hook principal (exit 0 sempre no finally).
  try {
    const ideModUrl = pathToFileURL(path.join(__dirname, "post-merge-ide.mjs")).href;
    const ideMod = await import(ideModUrl);
    if (typeof ideMod.run === "function") {
      const ideRes = ideMod.run(process.cwd());
      if (ideRes && ideRes.action === "reattached" && ideRes.message) {
        log.info(`post-merge-ide: ${ideRes.message}`);
      }
    }
  } catch {
    // best-effort: falha do módulo IDE não bloqueia o hook principal
  }
}

main().catch(() => {}).finally(() => process.exit(0)); // MFX-002: nunca bloqueia
