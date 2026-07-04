#!/usr/bin/env node
/**
 * Pre-push hook — bloqueia push direto na master e exige PR aberto.
 *
 * Regra: nenhum código pode chegar à master sem passar por PR review.
 *
 * Regras especiais:
 *   (a) Deleções de branch remota (local_sha zerado no stdin) → sempre permitidas.
 *   (b) Primeira publicação de uma branch com issue-<N> aberta → permitida (PR nasce depois).
 *   (c) Mensagens sem path vendorizado — sugere `prismanage github sync pr`.
 */
const { spawnSync } = require("child_process");
const fs = require("fs");
const path = require("path");
const { pathToFileURL } = require("url");
const { defaultLogger: log } = require("./lib/logger.cjs");
const { execSync } = require("child_process");

const ZERO_SHA = "0000000000000000000000000000000000000000";

function getBranch() {
  try {
    return execSync("git branch --show-current", { encoding: "utf-8" }).trim();
  } catch (err) {
    log.error("Falha ao obter branch atual");
    throw err;
  }
}

/**
 * Lê as linhas do stdin do pre-push (fornecidas pelo git):
 *   <local_ref> <local_sha> <remote_ref> <remote_sha>
 * Retorna true se TODOS os refs sendo empurrados são deleções
 * (local_sha = ZERO_SHA, i.e., `git push origin --delete <branch>`).
 *
 * Usa fd 0 (stdin) para leitura síncrona — compatível com Windows e Unix.
 */
function isPushDeletionOnly() {
  try {
    // fd 0 = stdin; funciona em Windows e Unix (git fornece stdin para hooks)
    const input = fs.readFileSync(0, { encoding: "utf-8" });
    const lines = input.trim().split("\n").filter(Boolean);
    if (lines.length === 0) return false;
    return lines.every((line) => {
      const parts = line.trim().split(/\s+/);
      // local_sha é o segundo campo
      return parts[1] === ZERO_SHA;
    });
  } catch {
    return false;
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

/**
 * Verifica se a branch tem o padrão issue-<N> e se essa issue está aberta no repo.
 * Usado para permitir o primeiro push (chicken-and-egg: PR não existe ainda).
 */
function branchHasOpenIssue(branch) {
  const m = String(branch).match(/issue-(\d+)/i);
  if (!m) return false;
  const issueNumber = m[1];
  const result = spawnSync(
    "gh",
    ["issue", "view", issueNumber, "--repo", `${OWNER}/${REPO}`, "--json", "state", "--jq", ".state"],
    { encoding: "utf-8", shell: false, timeout: 10000 }
  );
  if (result.status !== 0) return false;
  return result.stdout.trim().toUpperCase() === "OPEN";
}

async function main() {
  // (a) Deleções: stdin com local_sha zerado → exit 0 imediatamente
  if (isPushDeletionOnly()) {
    process.exit(0);
  }

  const branch = getBranch();

  // BLOQUEIO 1: push direto para master/main/deploy
  if (PROTECTED_BRANCHES.includes(branch)) {
    log.error("PUSH BLOQUEADO — Push direto para '" + branch + "' e proibido.");
    log.info("");
    log.info("Todo codigo deve chegar a master via Pull Request.");
    log.info("");
    log.info("Fluxo correto:");
    log.info("  1. Trabalhe numa branch:  git checkout -b feat/minha-feature");
    log.info("  2. Commit:                git commit -m \"feat: descricao\"");
    log.info("  3. Push da branch:        git push -u origin feat/minha-feature");
    log.info("  4. Abrir PR:              prismanage github sync pr \"substring\"");
    log.info("  5. Merge apos review:     prismanage github sync done \"substring\"");
    log.info("");
    log.info("Para HOTFIX de producao (somente emergencias):");
    log.info("   git push --no-verify  # pula hooks intencionalmente");
    log.info("");
    process.exit(1);
  }

  // Primeiro push: branch ainda não existe remotamente
  const remoteCheck = spawnSync("git", ["ls-remote", "--heads", "origin", branch], { encoding: "utf-8" });
  if (!remoteCheck.stdout.trim()) {
    // (b) Se a branch tem issue-<N> com issue aberta → permitir (PR nasce depois)
    if (branchHasOpenIssue(branch)) {
      log.info(`Primeiro push da branch '${branch}' (issue detectada) — crie o PR em seguida:`);
      log.info(`   prismanage github sync pr`);
      process.exit(0);
    }

    // Branch sem issue-N: aviso mas permite (usuário pode criar PR manualmente)
    log.info(`Primeiro push da branch '${branch}' — crie o PR em seguida:`);
    log.info(`   prismanage github sync pr "<substring-titulo>"`);
    process.exit(0);
  }

  // BLOQUEIO 2: branch sem PR aberto
  const prs = getOpenPRsForBranch(branch);
  if (prs === null) {
    log.error("Nao foi possivel verificar PRs abertos. Push bloqueado por seguranca.");
    process.exit(1);
  }

  if (prs.length === 0) {
    log.error("PUSH BLOQUEADO — Nenhum PR aberto para branch '" + branch + "'.");
    log.info("");
    log.info("Antes de dar push, crie o PR:");
    log.info("   prismanage github sync pr");
    log.info("");
    log.info("Se o PR ja existe mas nao foi detectado:");
    log.info("   gh pr list --head " + branch);
    log.info("");
    log.info("Para pular esta verificacao (nao recomendado):");
    log.info("   git push --no-verify");
    log.info("");
    process.exit(1);
  }

  log.success(`PR aberto encontrado: ${prs[0].title} (#${prs[0].number})`);
  log.info(`   ${prs[0].url}`);

  // Rodar plugins com when: ["pre-push"] (warns informativos, não bloqueiam)
  await runPrePushPlugins();

  // Mostrar reviews via prismanage --json (output limpo, sem ANSI)
  showReviews();

  process.exit(0);
}

async function runPrePushPlugins() {
  try {
    // Descobrir plugins com when: ["pre-push"] — usa listPlugins() direto
    // (função interna do engine, estável para consumo programático) em vez
    // do CLI, já que `prismanage list` não expõe mais --json.
    const listMjsUrl = pathToFileURL(path.join(__dirname, "../src/_engine/list.mjs")).href;
    const { listPlugins } = await import(listMjsUrl);
    const { commands } = await listPlugins();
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

main().catch((err) => {
  log.error(`pre-push falhou inesperadamente: ${err && err.message ? err.message : err}`);
  process.exit(1);
});
