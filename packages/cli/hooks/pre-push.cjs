#!/usr/bin/env node
/**
 * Pre-push hook — bloqueia push direto na master e exige PR aberto
 *
 * Regra: nenhum código pode chegar à master sem passar por PR review.
 */
const { spawnSync } = require("child_process");
const path = require("path");
const { defaultLogger: log } = require("./lib/logger.cjs");
const { execSync } = require("child_process");

function getBranch() {
  try {
    return execSync("git branch --show-current", { encoding: "utf-8" }).trim();
  } catch (err) {
    log.error("Falha ao obter branch atual");
    throw err;
  }
}

const prismanage = path.join(__dirname, "../bin/prismanage.mjs");

const PROTECTED_BRANCHES = ["master", "main", "deploy"];

// FONTE ÚNICA: lê owner/repo do manage.config.json (bloco `repo`). env > config.
// Sem fallback mágico de projeto antigo — se ausente, falha cedo e claro.
const { resolveProjectRoot, loadConfigTolerant } = require("./lib/root.cjs");
const _cfg = loadConfigTolerant(resolveProjectRoot());
const OWNER = process.env.GITHUB_REPO_OWNER ?? _cfg.repo?.owner;
const REPO = process.env.GITHUB_REPO_NAME ?? _cfg.repo?.name;

if (!OWNER || !REPO) {
  log.error("repo.owner/name ausente em manage.config.json — rode: prismanage setup check github");
  process.exit(1);
}

function getOpenPRsForBranch(branch) {
  const result = spawnSync(
    "gh",
    [
      "pr", "list",
      "--repo", `${OWNER}/${REPO}`,
      "--head", branch,
      "--state", "open",
      "--json", "number,url,title",
    ],
    { encoding: "utf-8", shell: false, timeout: 15000 }
  );

  if (result.status !== 0) {
    log.error("Falha ao consultar PRs abertos. Verifique autenticação do gh CLI.");
    return null;
  }

  try {
    return JSON.parse(result.stdout.trim() || "[]");
  } catch {
    return null;
  }
}

function main() {
  const branch = getBranch();

  // 🚨 BLOQUEIO 1: push direto para master/main/deploy
  if (PROTECTED_BRANCHES.includes(branch)) {
    log.error("PUSH BLOQUEADO — Push direto para '" + branch + "' é proibido.");
    log.info("");
    log.info("Todo código deve chegar à master via Pull Request.");
    log.info("");
    log.info("Fluxo correto:");
    log.info("  1. Trabalhe numa branch:  git checkout -b feat/minha-feature");
    log.info("  2. Commit:                 git commit -m \"feat: descricao\"");
    log.info("  3. Push da branch:         git push -u origin feat/minha-feature");
    log.info("  4. Abrir PR:               node prismanage/bin/prismanage.mjs github pr \"substring\"");
    log.info("  5. Merge após review:      node prismanage/bin/prismanage.mjs github done \"substring\"");
    log.info("");
    log.info("Para HOTFIX de produção (somente emergências):");
    log.info("   git push --no-verify  # pula hooks intencionalmente");
    log.info("");
    process.exit(1);
  }

  // Primeiro push: branch ainda não existe remotamente — permite para criar PR depois
  const remoteCheck = spawnSync("git", ["ls-remote", "--heads", "origin", branch], { encoding: "utf-8" });
  if (!remoteCheck.stdout.trim()) {
    log.info(`Primeiro push da branch '${branch}' — crie o PR em seguida:`);
    log.info(`   node prismanage/bin/prismanage.mjs github sync pr <substring-titulo>`);
    process.exit(0);
  }

  // 🚨 BLOQUEIO 2: branch sem PR aberto
  const prs = getOpenPRsForBranch(branch);
  if (prs === null) {
    log.error("Não foi possível verificar PRs abertos. Push bloqueado por segurança.");
    process.exit(1);
  }

  if (prs.length === 0) {
    log.error("PUSH BLOQUEADO — Nenhum PR aberto para branch '" + branch + "'.");
    log.info("");
    log.info("Antes de dar push, crie o PR:");
    log.info("   node prismanage/bin/prismanage.mjs github pr \"substring do titulo\"");
    log.info("");
    log.info("Se o PR já existe mas não foi detectado:");
    log.info("   gh pr list --head " + branch);
    log.info("");
    log.info("Para pular esta verificação (não recomendado):");
    log.info("   git push --no-verify");
    log.info("");
    process.exit(1);
  }

  log.success(`PR aberto encontrado: ${prs[0].title} (#${prs[0].number})`);
  log.info(`   ${prs[0].url}`);

  // Rodar plugins com when: ["pre-push"] (warns informativos, não bloqueiam)
  runPrePushPlugins();

  // Mostrar reviews via prismanage --json (output limpo, sem ANSI)
  showReviews();

  process.exit(0);
}

function runPrePushPlugins() {
  try {
    // Descobrir plugins com when: ["pre-push"]
    const listResult = spawnSync("node", [prismanage, "--list", "--json"], { encoding: "utf-8", timeout: 10000 });
    if (listResult.status !== 0 || !listResult.stdout.trim()) return;

    const { commands } = JSON.parse(listResult.stdout);
    const plugins = (commands || []).filter(c => Array.isArray(c.when) && c.when.includes("pre-push"));
    if (!plugins.length) return;

    for (const { domain, action, subcommand } of plugins) {
      const result = spawnSync(
        "node",
        [prismanage, domain, action, subcommand, "--json"],
        { encoding: "utf-8", timeout: 20000 }
      );
      if (result.status !== 0 || !result.stdout.trim()) continue;

      let data;
      try { data = JSON.parse(result.stdout); } catch { continue; }

      const r = data.results?.[0];
      if (!r || r.ok) continue;

      log.info("");
      log.warn(`[${domain} ${action} ${subcommand}] ${r.message}`);
      const lines = (r.details || []).filter(Boolean).slice(0, 6);
      for (const line of lines) log.info(`  ${line}`);
      if (r.fix_hint) log.info(`  ℹ ${r.fix_hint}`);
    }
  } catch {
    // best-effort — nunca bloqueia o push
  }
}

function showReviews() {
  try {
    const result = spawnSync(
      "node",
      [prismanage, "github", "check", "reviews", "--json"],
      { encoding: "utf-8", timeout: 12000 }
    );
    if (result.status !== 0 || !result.stdout.trim()) return;

    const data = JSON.parse(result.stdout);
    const r = data.results?.[0];
    if (!r?.details?.length) return;

    // Filtrar linha de PR URL (já exibida acima) e linhas de hint
    const lines = r.details.filter(l => l && !l.startsWith("PR: http") && !l.startsWith("ℹ"));
    if (!lines.length) return;

    log.info("");
    log.warn(r.message);
    for (const line of lines) {
      log.info(line ? `  ${line}` : "");
    }
    log.info("  ℹ prismanage github check reviews --verbose para inline comments");
    log.info("");
  } catch {
    // best-effort — não bloqueia o push
  }
}

main();
