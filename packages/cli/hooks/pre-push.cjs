#!/usr/bin/env node
/**
 * Pre-push hook — bloqueia push direto na master e exige PR aberto.
 *
 * Regra: nenhum código pode chegar à master sem passar por PR review.
 *
 * Regras especiais:
 *   (a) Deleções de branch remota (local_sha zerado no stdin) → sempre permitidas.
 *   (b) Primeira publicação de uma branch com issue-<N> aberta → permitida (PR nasce depois).
 *   (c) Push de branch já no remote, sem PR, mas com issue-<N> aberta → permitido
 *       (fluxo sync pr: push interno antes do create — fix #146).
 *
 * A DECISÃO (allow/block) é delegada à pure function decidePushPermission
 * (lib/permission.cjs), testável sem IO. Este script apenas reúne as entradas
 * (remoteExists, openPRs, hasOpenIssue) e age conforme o veredicto.
 */
const { spawnSync } = require("child_process");
const fs = require("fs");
const path = require("path");
const { pathToFileURL } = require("url");
const { defaultLogger: log } = require("./lib/logger.cjs");
const { execSync } = require("child_process");
const {
  issueNumberFromBranch,
  decidePushPermission,
} = require("./lib/permission.cjs");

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
 * Usado para permitir pushes chicken-and-egg (PR ainda não existe): primeiro
 * publish E re-push no meio de um `sync pr` (branch já no remote, sem PR).
 * Retorna false para branches sem issue-<N> ou com issue fechada — preserves
 * orphan-push protection.
 */
function branchHasOpenIssue(branch) {
  const issueNumber = issueNumberFromBranch(branch);
  if (issueNumber === null) return false;
  const result = spawnSync(
    "gh",
    ["issue", "view", String(issueNumber), "--repo", `${OWNER}/${REPO}`, "--json", "state", "--jq", ".state"],
    { encoding: "utf-8", shell: false, timeout: 10000 }
  );
  if (result.status !== 0) return false;
  return result.stdout.trim().toUpperCase() === "OPEN";
}

async function main() {
  // (a) Deleções: short-circuit antes de qualquer IO (preserva comportamento
  //     original — evita getBranch/ls-remote durante `push --delete`).
  const isDeletionOnly = isPushDeletionOnly();
  if (isDeletionOnly) {
    process.exit(0);
  }

  const branch = getBranch();

  // Branch já existe no remote? (distingue primeiro push de re-push)
  const remoteCheck = spawnSync("git", ["ls-remote", "--heads", "origin", branch], { encoding: "utf-8" });
  const remoteExists = !!remoteCheck.stdout.trim();

  // PRs abertos para a branch — só consulta se a branch já está no remote
  // (primeiro push nunca tem PR). null = consulta falhou.
  let openPRs = null;
  if (remoteExists) {
    openPRs = getOpenPRsForBranch(branch);
  }

  // Issue aberta vinculada à branch — só consulta gh se a branch casa issue-<N>
  // e se estamos num caminho que precisa da exceção chicken-and-egg.
  let hasOpenIssue = false;
  const issueNumber = issueNumberFromBranch(branch);
  if (issueNumber !== null) {
    // Primeiro push usa a exceção; branch existente só usa se não há PR.
    const needsIssueCheck = !remoteExists || !openPRs || openPRs.length === 0;
    if (needsIssueCheck) {
      hasOpenIssue = branchHasOpenIssue(branch);
    }
  }

  const decision = decidePushPermission({
    branch,
    isDeletionOnly,
    remoteExists,
    openPRs,
    hasOpenIssue,
  });

  if (!decision.allow) {
    if (decision.message) log.error(decision.message);
    if (decision.hint) for (const line of decision.hint) log.info(line);
    process.exit(1);
  }

  // Allow paths — log informativo (exceto deletion e pr-open silenciosos)
  if (decision.message) log.info(decision.message);
  if (decision.hint) for (const line of decision.hint) log.info(line);

  if (decision.reason === "pr-open" && openPRs && openPRs.length > 0) {
    log.success(`PR aberto encontrado: ${openPRs[0].title} (#${openPRs[0].number})`);
    log.info(`   ${openPRs[0].url}`);
  }

  // Plugins pre-push e reviews só rodam quando a branch já tem contexto no
  // remote (pr-open ou issue-linked-no-pr). Primeiro push/deleção pulam.
  if (remoteExists) {
    await runPrePushPlugins();
    showReviews();
  }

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
      // Timeout 5min: plugins pre-push podem rodar lint+test+tsc em paralelo.
      // (#180 — gate de qualidade pré-push)
      const result = spawnSync(
        "node",
        [prismanage, domain, action, subcommand, "--json"],
        { encoding: "utf-8", timeout: 300000 }
      );
      if (result.status !== 0 || !result.stdout.trim()) {
        // Fail-closed: se o plugin não rodou (crash/timeout/env ausente),
        // trata como falha — push não segue. (#180)
        log.info("");
        log.error(`[${domain} ${action} ${subcommand}] plugin não respondeu (status=${result.status}) — fail-closed`);
        log.info("  ℹ bypass com SKIP_PRE_PUSH=1 git push ou git push --no-verify");
        process.exit(1);
      }

      let data;
      try { data = JSON.parse(result.stdout); } catch {
        log.info("");
        log.error(`[${domain} ${action} ${subcommand}] JSON inválido do plugin — fail-closed`);
        process.exit(1);
      }

      const r = data.results?.[0];
      if (!r || r.ok) continue;

      // Fail-closed: plugin retornou ok=false → bloqueia push. (#180)
      log.info("");
      log.error(`[${domain} ${action} ${subcommand}] ${r.message}`);
      const lines = (r.details || []).filter(Boolean).slice(0, 10);
      for (const line of lines) log.info(`  ${line}`);
      if (r.fix_hint) log.info(`  ℹ ${r.fix_hint}`);
      process.exit(1);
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
