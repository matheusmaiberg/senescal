#!/usr/bin/env node
/**
 * Verifica se o commit está vinculado a trabalho rastreado no GitHub.
 *
 * Regra: toda branch feat/*, fix/*, docs/*, etc. DEVE estar vinculada, em
 * ordem de precedência (determinístico, barato primeiro):
 *   1. branch `<tipo>/issue-<N>` com issue real no repositório
 *   2. PR aberto para a branch
 *   3. item no GitHub Project com título parecido (legado, fuzzy)
 */
const { spawnSync } = require("child_process");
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
const { gitu } = require("./lib/queries.cjs");

const PROTECTED_BRANCHES = ["master", "main", "deploy"];
const ALLOWED_PREFIXES = ["feat/", "fix/", "docs/", "style/", "refactor/", "perf/", "test/", "chore/", "seo/", "content/", "data/"];

function slugFromBranch(branch) {
  for (const prefix of ALLOWED_PREFIXES) {
    if (branch.startsWith(prefix)) {
      return branch.slice(prefix.length).replace(/-/g, " ");
    }
  }
  return branch.replace(/-/g, " ");
}

/** 1º gate: branch issue-<N> → a issue existe no repositório? (1 chamada REST) */
function findRepoIssueFromBranch(branch) {
  const m = String(branch).match(/[/-]issue-(\d+)(?:[-_]|$)/i);
  if (!m) return null;
  const result = spawnSync("gh", ["issue", "view", m[1], "--json", "number,title"], {
    encoding: "utf-8", shell: false, timeout: 10000,
  });
  if (result.status !== 0) return null;
  try {
    const issue = JSON.parse(result.stdout);
    return { title: issue.title, number: issue.number, via: "issue da branch" };
  } catch { return null; }
}

/** 2º gate: existe PR aberto para a branch? (1 chamada) */
function findOpenPrForBranch(branch) {
  const result = spawnSync("gh", ["pr", "list", "--head", branch, "--state", "open", "--json", "number,title"], {
    encoding: "utf-8", shell: false, timeout: 10000,
  });
  if (result.status !== 0) return null;
  try {
    const pr = JSON.parse(result.stdout)[0];
    return pr ? { title: pr.title, number: pr.number, via: "PR aberto" } : null;
  } catch { return null; }
}

function findItemInProject(slug) {
  const words = slug.split(/\s+/).filter(w => w.length > 2);
  if (words.length === 0) return null;

  const allItems = [];
  let after = null;

  try {
    do {
      const payload = JSON.stringify({ query: gitu.queries.projectItems, variables: { id: gitu.PROJECT_ID, after } });
      const result = spawnSync("gh", ["api", "graphql", "--input", "-"], {
        input: payload,
        encoding: "utf-8",
        shell: false,
        timeout: 10000,
      });
      if (result.status !== 0) break;
      const data = JSON.parse(result.stdout);
      const page = data?.data?.node?.items;
      (page?.nodes || []).forEach(n => allItems.push(n));
      after = page?.pageInfo?.hasNextPage ? page.pageInfo.endCursor : null;
    } while (after);

    for (const item of allItems) {
      const title = item.content?.title || "";
      const titleLower = title.toLowerCase();
      const matchCount = words.filter(w => titleLower.includes(w)).length;
      if (matchCount >= Math.ceil(words.length / 2)) {
        return { title, number: item.content?.number };
      }
    }

    const firstWord = words[0];
    if (firstWord) {
      for (const item of allItems) {
        const title = item.content?.title || "";
        if (title.toLowerCase().includes(firstWord)) {
          return { title, number: item.content?.number };
        }
      }
    }
  } catch {
    return null;
  }

  return null;
}

function main() {
  const branch = getBranch();

  // 🚨 BLOQUEIO ABSOLUTO: commits direto na master/main/deploy
  if (PROTECTED_BRANCHES.includes(branch)) {
    log.error("COMMIT BLOQUEADO — Commits direto na '" + branch + "' são proibidos.");
    log.info("");
    log.info("O fluxo correto é:");
    log.info("  1. Criar draft:   node prismanage/bin/prismanage.mjs github create \"prefix: descricao\"");
    log.info("  2. Aprovar no GitHub Project");
    log.info("  3. Iniciar:       node prismanage/bin/prismanage.mjs github start \"substring\"");
    log.info("  4. Commitar na branch feat/* gerada");
    log.info("  5. Abrir PR:      node prismanage/bin/prismanage.mjs github pr \"substring\"");
    log.info("");
    log.info("Para HOTFIX de produção (somente emergências):");
    log.info("   git commit --no-verify  # pula hooks intencionalmente");
    log.info("");
    process.exit(1);
  }

  const hasPrefix = ALLOWED_PREFIXES.some(p => branch.startsWith(p));
  if (!hasPrefix) {
    log.warn(`Branch '${branch}' não segue o padrão feat/fix/docs/etc.`);
    log.info("Considere renomear ou documentar manualmente no GitHub Project.");
    process.exit(0);
  }

  // Ordem de precedência: determinístico e barato primeiro, fuzzy por último.
  const linked =
    findRepoIssueFromBranch(branch) ||
    findOpenPrForBranch(branch) ||
    findItemInProject(slugFromBranch(branch));

  if (linked) {
    const via = linked.via || "GitHub Project";
    log.success(`Vinculado (${via}): "${linked.title}"${linked.number ? ` (#${linked.number})` : ""}`);
    process.exit(0);
  }

  log.error("COMMIT BLOQUEADO — trabalho não rastreado no GitHub");
  log.info(`Branch:  ${branch}`);
  log.info("Aceito como vínculo: branch <tipo>/issue-<N> · PR aberto · item no Project.");
  log.info("");
  log.info("O que fazer:");
  log.info("");
  log.info("1. Issue existe? Inicie por ela (branch determinística):");
  log.info("   prismanage github sync start <numero-da-issue>");
  log.info("");
  log.info("2. Issue não existe? Crie a issue-playbook primeiro:");
  log.info('   prismanage github make issue --title "..." --milestone <n>');
  log.info("");
  log.info("3. Para pular esta verificação (não recomendado):");
  log.info("   git commit --no-verify");
  log.info("");

  process.exit(1);
}

main();
