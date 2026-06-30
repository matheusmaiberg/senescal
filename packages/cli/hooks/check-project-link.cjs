#!/usr/bin/env node
/**
 * Verifica se o commit está vinculado a uma task do GitHub Project.
 *
 * Regra: toda branch feat/*, fix/*, docs/*, etc. DEVE ter um item
 * correspondente no GitHub Project (config: manage.config.json → githubProject).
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

  const slug = slugFromBranch(branch);
  const item = findItemInProject(slug);

  if (item) {
    log.success(`Vinculado ao GitHub Project: "${item.title}"${item.number ? ` (#${item.number})` : ""}`);
    process.exit(0);
  }

  log.error("COMMIT BLOQUEADO — Task não encontrada no GitHub Project");
  log.info(`Branch:  ${branch}`);
  log.info(`Slug:    ${slug}`);
  log.info("Toda alteração deve estar vinculada a uma task no quadro.");
  log.info("");
  log.info("O que fazer:");
  log.info("");
  log.info("1. Se a task NÃO existe no quadro:");
  log.info('   node prismanage/bin/prismanage.mjs github create "prefix: descricao" \\');
  log.info("     --type <Type> --priority <Priority> --size <Size>");
  log.info("");
  log.info("2. Se a task EXISTE mas o título é diferente:");
  log.info('   node prismanage/bin/prismanage.mjs github start "substring do titulo"');
  log.info("   # Isso cria a branch correta e converte draft → issue");
  log.info("");
  log.info("3. Se é uma subtask:");
  log.info('   node prismanage/bin/prismanage.mjs github subtask "titulo do pai" \\');
  log.info('     --title "sub: descricao"');
  log.info("");
  log.info("4. Para pular esta verificação (não recomendado):");
  log.info("   git commit --no-verify");
  log.info("");

  process.exit(1);
}

main();
