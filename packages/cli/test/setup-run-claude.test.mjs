/**
 * test/setup-run-claude.test.mjs — setup/run/claude.mjs
 *
 * Cobre a regressão real que motivou este arquivo: os templates ficaram
 * dessincronizados da instalação em produção (só 2 dos hooks eram
 * provisionados, e o `session-guard`/`pretool-guard` do template invocavam um
 * caminho vendorizado que nenhum projeto atual possui). Este teste garante
 * que `setup run claude`:
 *   (a) cria a árvore de hooks modular em .claude/hooks/ (entry-point,
 *       engine, rules, conditions, actions, lib, config — arquitetura do
 *       commit 9731fff / PR #408, que substituiu os 7 monólitos antigos)
 *   (b) mescla os blocos do snippet em settings.json (SessionStart x1,
 *       PreToolUse x2, PostToolUse x1, SessionEnd x1 — todos apontando para
 *       entry-points/run.mjs, exceto o test-lock-guard)
 *   (c) é idempotente na segunda execução
 *   (d) dry-run não escreve nada
 *
 * Hermético: tmpDir + ctx fake no contrato público run(ctx).
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fsSync from 'node:fs';
import os from 'node:os';
import nodePath from 'node:path';

import { PACKAGE_ROOT, resetProjectRootCache } from '../src/_engine/root.mjs';
import { invalidateManageConfig } from '../src/lib/manage-config.mjs';
import claudePlugin, {
  rosterColorFor,
  colorDriftOf,
} from '../src/setup/run/claude.mjs';

const TEMPLATES_PERSONAS_DIR = nodePath.join(PACKAGE_ROOT, 'templates', 'claude', 'personas');

// Amostra determinística de cada camada da árvore modular de hooks
// (commit 9731fff / PR #408): entry-point universal, engine, config, uma rule
// por função crítica, condition, action, lib compartilhada e o guard de TDD
// (único monólito mantido fora do modular).
const EXPECTED_HOOK_FILES = [
  'entry-points/run.mjs',
  'engine/runner.mjs',
  'engine/config-loader.mjs',
  'config.json',
  'rules/senescal-lock.mjs',
  'rules/package-manager.mjs',
  'rules/dirty-tree.mjs',
  'rules/protected-branch.mjs',
  'rules/session-rehydrate.mjs',
  'rules/session-identity.mjs',
  'rules/issue-state-check.mjs',
  'rules/master-write-guard.mjs',
  'rules/clear-hint.mjs',
  'conditions/command-matches.mjs',
  'actions/deny.mjs',
  'lib/command-verbs.mjs',
  'pretool-test-lock-guard.mjs',
];

// Comandos que settings.json pode referenciar: o entry-point universal
// (despacha via config.json p/ todas as rules) e o guard de TDD standalone.
const SETTINGS_HOOK_BASENAMES = ['entry-points/run.mjs', 'pretool-test-lock-guard.mjs'];

function tmpDir(prefix) {
  return fsSync.realpathSync(fsSync.mkdtempSync(nodePath.join(os.tmpdir(), prefix)));
}
function writeCanonical(dir, obj = {}) {
  const d = nodePath.join(dir, '.senescal');
  fsSync.mkdirSync(d, { recursive: true });
  fsSync.writeFileSync(nodePath.join(d, 'config.json'), JSON.stringify(obj), 'utf8');
}
async function withRoot(root, fn) {
  const prev = process.env.SENESCAL_ROOT;
  resetProjectRootCache(); invalidateManageConfig();
  process.env.SENESCAL_ROOT = root;
  try { return await fn(); }
  finally {
    resetProjectRootCache(); invalidateManageConfig();
    if (prev === undefined) delete process.env.SENESCAL_ROOT;
    else process.env.SENESCAL_ROOT = prev;
  }
}
function ctx(root, { dryRun = false, overwrite = false, vscode = false, preserveExisting = false } = {}) {
  return {
    log: { info() {}, warn() {}, success() {}, error() {} },
    paths: { root },
    args: { dryRun, flags: { overwrite, vscode, ...(preserveExisting ? { 'preserve-existing': true } : {}) } },
  };
}
function readJson(p) { return JSON.parse(fsSync.readFileSync(p, 'utf8')); }
/** Walk recursivo — todos os arquivos (paths absolutos) sob `dir`. */
function walkFiles(dir, acc = []) {
  for (const entry of fsSync.readdirSync(dir, { withFileTypes: true })) {
    const full = nodePath.join(dir, entry.name);
    if (entry.isDirectory()) walkFiles(full, acc);
    else acc.push(full);
  }
  return acc;
}

test('(a) instalação limpa cria a árvore de hooks modular', async () => {
  const dir = tmpDir('src-hooks-files-');
  try {
    writeCanonical(dir, { repo: { owner: 'a', name: 'b' } });
    await withRoot(dir, async () => {
      const r = await claudePlugin.run(ctx(dir));
      assert.equal(r.ok, true);
      for (const file of EXPECTED_HOOK_FILES) {
        const p = nodePath.join(dir, '.claude', 'hooks', file);
        assert.ok(fsSync.existsSync(p), `esperava ${file} criado`);
      }
    });
  } finally { fsSync.rmSync(dir, { recursive: true, force: true }); }
});

test('(a2) instalação copia hooks/lib/ recursivamente (command-verbs.mjs — #163)', async () => {
  const dir = tmpDir('src-hooks-lib-');
  try {
    writeCanonical(dir, { repo: { owner: 'a', name: 'b' } });
    await withRoot(dir, async () => {
      const r = await claudePlugin.run(ctx(dir));
      assert.equal(r.ok, true);
      // O módulo compartilhado importado pelos 4 hooks mora em hooks/lib/. Se o
      // provisionamento de hooks/ não for recursivo, os hooks quebram em runtime
      // (ImportError) e nenhum dos testes flat acima percebe. Assert determinístico.
      const libFile = nodePath.join(dir, '.claude', 'hooks', 'lib', 'command-verbs.mjs');
      assert.ok(fsSync.existsSync(libFile), 'esperava hooks/lib/command-verbs.mjs copiado (recursão de hooks/)');
    });
  } finally { fsSync.rmSync(dir, { recursive: true, force: true }); }
});

test('(b) settings.json recebe os blocos do snippet nos eventos certos', async () => {
  const dir = tmpDir('src-hooks-settings-');
  try {
    writeCanonical(dir, { repo: { owner: 'a', name: 'b' } });
    await withRoot(dir, async () => {
      await claudePlugin.run(ctx(dir));
      const settings = readJson(nodePath.join(dir, '.claude', 'settings.json'));
      // Arquitetura modular (commit 9731fff / PR #408): 1 entry-point universal
      // por evento (engine despacha as rules via config.json) + o guard de TDD
      // standalone no PreToolUse Edit|Write.
      assert.equal(settings.hooks.SessionStart.length, 1, 'SessionStart: entry-points/run.mjs');
      assert.equal(settings.hooks.PreToolUse.length, 2, 'PreToolUse: entry-points/run.mjs (Bash) + pretool-test-lock-guard.mjs (Edit|Write)');
      assert.equal(settings.hooks.PostToolUse.length, 1, 'PostToolUse: entry-points/run.mjs (Bash)');
      assert.equal(settings.hooks.SessionEnd.length, 1, 'SessionEnd: entry-points/run.mjs');

      const allCommands = [
        ...settings.hooks.SessionStart,
        ...settings.hooks.PreToolUse,
        ...settings.hooks.PostToolUse,
        ...settings.hooks.SessionEnd,
      ].flatMap(block => block.hooks.map(h => h.command));
      for (const command of allCommands) {
        assert.ok(
          SETTINGS_HOOK_BASENAMES.some(base => command.includes(base)),
          `comando inesperado em settings.json: ${command}`,
        );
      }
      // 5 comandos no total: entry-point em 4 eventos + guard de TDD 1x.
      assert.equal(allCommands.length, 5, '5 comandos de hook somando os eventos');
      assert.equal(allCommands.filter(c => c.includes('entry-points/run.mjs')).length, 4, 'entry-point em SessionStart/PreToolUse/PostToolUse/SessionEnd');
      assert.equal(allCommands.filter(c => c.includes('pretool-test-lock-guard.mjs')).length, 1, 'pretool-test-lock-guard 1x');
    });
  } finally { fsSync.rmSync(dir, { recursive: true, force: true }); }
});

test('(c) segunda execução é idempotente (sem duplicar hooks)', async () => {
  const dir = tmpDir('src-hooks-idempotent-');
  try {
    writeCanonical(dir, { repo: { owner: 'a', name: 'b' } });
    await withRoot(dir, async () => {
      await claudePlugin.run(ctx(dir));
      const r2 = await claudePlugin.run(ctx(dir));
      assert.equal(r2.ok, true);
      const settings = readJson(nodePath.join(dir, '.claude', 'settings.json'));
      assert.equal(settings.hooks.SessionStart.length, 1);
      assert.equal(settings.hooks.PreToolUse.length, 2);
      assert.equal(settings.hooks.PostToolUse.length, 1);
      assert.match(r2.message, /já presentes|0 arquivo\(s\)/);
    });
  } finally { fsSync.rmSync(dir, { recursive: true, force: true }); }
});

test('(d) dry-run não escreve nada', async () => {
  const dir = tmpDir('src-hooks-dry-');
  try {
    writeCanonical(dir, { repo: { owner: 'a', name: 'b' } });
    await withRoot(dir, async () => {
      const r = await claudePlugin.run(ctx(dir, { dryRun: true }));
      assert.equal(r.ok, true);
      assert.equal(r.dry_run, true);
      assert.ok(!fsSync.existsSync(nodePath.join(dir, '.claude')), 'nenhum arquivo escrito');
    });
  } finally { fsSync.rmSync(dir, { recursive: true, force: true }); }
});

test('(k) default sobrescreve arquivo adulterado; --preserve-existing pula e reporta (#289)', async () => {
  const dir = tmpDir('src-default-overwrite-');
  try {
    writeCanonical(dir, { repo: { owner: 'a', name: 'b' } });
    await withRoot(dir, async () => {
      const r1 = await claudePlugin.run(ctx(dir));
      assert.equal(r1.ok, true);
      // Arquivo do loop principal (não settings.json — merge não é governado pela flag).
      const target = nodePath.join(dir, '.claude', 'hooks', 'config.json');
      const provisioned = fsSync.readFileSync(target, 'utf8');
      const sentinel = 'SENTINELA-289-nao-sobrescrever';

      // Sem flag: overwrite é o DEFAULT — o arquivo adulterado é restaurado.
      fsSync.writeFileSync(target, sentinel, 'utf8');
      const r2 = await claudePlugin.run(ctx(dir));
      assert.equal(r2.ok, true);
      assert.equal(fsSync.readFileSync(target, 'utf8'), provisioned, 'sem flag, arquivo existente deve ser sobrescrito (default #289)');
      assert.ok(!r2.details.some(d => d.startsWith('pulados') && d.includes('hooks/config.json')), 'sem flag, hooks/config.json não pode constar como pulado');

      // Com --preserve-existing: sentinela mantida e arquivo reportado como pulado.
      fsSync.writeFileSync(target, sentinel, 'utf8');
      const r3 = await claudePlugin.run(ctx(dir, { preserveExisting: true }));
      assert.equal(r3.ok, true);
      assert.equal(fsSync.readFileSync(target, 'utf8'), sentinel, 'com --preserve-existing, arquivo existente deve ser mantido');
      assert.ok(r3.details.some(d => d.startsWith('pulados') && d.includes('hooks/config.json')), 'com --preserve-existing, hooks/config.json deve constar como pulado');
    });
  } finally { fsSync.rmSync(dir, { recursive: true, force: true }); }
});

test('(g) gera agents.md consolidado a partir dos agents instalados', async () => {
  const dir = tmpDir('src-agents-index-');
  try {
    writeCanonical(dir, { repo: { owner: 'acme', name: 'rocket' } });
    await withRoot(dir, async () => {
      const r = await claudePlugin.run(ctx(dir));
      assert.equal(r.ok, true);
      const agentsMd = fsSync.readFileSync(nodePath.join(dir, '.claude', 'agents.md'), 'utf8');
      assert.match(agentsMd, /^# Agentes senescal/m);
      assert.match(agentsMd, /AUTO-GENERATED by senescal setup run claude/);
      assert.match(agentsMd, /## `github-implementor`/);
      assert.doesNotMatch(agentsMd, /\*\*Modelo:\*\*/);
      assert.match(agentsMd, /- \*\*Tools:\*\* Read, Write, Edit, Bash, Glob, Grep/);
      assert.match(agentsMd, /- \*\*Versão:\*\* \d+\.\d+\.\d+ · Revisão: 3/);
      assert.match(agentsMd, /- \*\*Descrição:\*\* Subagente que implementa uma issue no repositório acme\/rocket/);
    });
  } finally { fsSync.rmSync(dir, { recursive: true, force: true }); }
});

test('(h) gera claude.md consolidado a partir de skills e commands', async () => {
  const dir = tmpDir('src-claude-index-');
  try {
    writeCanonical(dir, { repo: { owner: 'acme', name: 'rocket' } });
    await withRoot(dir, async () => {
      const r = await claudePlugin.run(ctx(dir));
      assert.equal(r.ok, true);
      const claudeMd = fsSync.readFileSync(nodePath.join(dir, '.claude', 'claude.md'), 'utf8');
      assert.match(claudeMd, /^# Recursos Claude Code do senescal/m);
      assert.match(claudeMd, /AUTO-GENERATED by senescal setup run claude/);
      assert.match(claudeMd, /## Skills/);
      assert.match(claudeMd, /### senescal/);
      assert.match(claudeMd, /## Commands/);
      assert.match(claudeMd, /### senescal/);
      // Tokens aplicados no conteúdo copiado.
      assert.doesNotMatch(claudeMd, /\{\{REPO\}\}/);
      assert.match(claudeMd, /acme\/rocket/);
    });
  } finally { fsSync.rmSync(dir, { recursive: true, force: true }); }
});

test('(i) índices são idempotentes (segunda execução gera conteúdo idêntico)', async () => {
  const dir = tmpDir('src-index-idempotent-');
  try {
    writeCanonical(dir, { repo: { owner: 'a', name: 'b' } });
    await withRoot(dir, async () => {
      await claudePlugin.run(ctx(dir));
      const firstAgents = fsSync.readFileSync(nodePath.join(dir, '.claude', 'agents.md'), 'utf8');
      const firstClaude = fsSync.readFileSync(nodePath.join(dir, '.claude', 'claude.md'), 'utf8');
      const r2 = await claudePlugin.run(ctx(dir));
      assert.equal(r2.ok, true);
      const secondAgents = fsSync.readFileSync(nodePath.join(dir, '.claude', 'agents.md'), 'utf8');
      const secondClaude = fsSync.readFileSync(nodePath.join(dir, '.claude', 'claude.md'), 'utf8');
      assert.equal(firstAgents, secondAgents);
      assert.equal(firstClaude, secondClaude);
      assert.match(r2.message, /índices:/);
    });
  } finally { fsSync.rmSync(dir, { recursive: true, force: true }); }
});

test('(j) dry-run lista índices sem escrever', async () => {
  const dir = tmpDir('src-index-dry-');
  try {
    writeCanonical(dir, { repo: { owner: 'a', name: 'b' } });
    await withRoot(dir, async () => {
      const r = await claudePlugin.run(ctx(dir, { dryRun: true }));
      assert.equal(r.ok, true);
      assert.ok(r.details.some(d => d.includes('índices: adicionaria') && d.includes('agents.md') && d.includes('claude.md')));
      assert.ok(!fsSync.existsSync(nodePath.join(dir, '.claude', 'agents.md')));
      assert.ok(!fsSync.existsSync(nodePath.join(dir, '.claude', 'claude.md')));
    });
  } finally { fsSync.rmSync(dir, { recursive: true, force: true }); }
});

// Regressão issue #69: {{WORKDIR}} não é mais tokenizado a partir de
// paths.root — os docs/workflows resolvem a raiz do worktree principal em
// RUNTIME (`git worktree list --porcelain`). Prova de ponta: provisiona para
// um dir temporário (que simula rodar de dentro de uma worktree qualquer) e
// confirma que NENHUM arquivo sob .claude/ (walk RECURSIVO — inclui
// commands/, não só agents/skills/workflows; achado real de review: um scan
// raso deixava commands/ passar sem substituição e sem ser escaneado) carrega
// o path absoluto do dir usado no provisionamento nem o token `{{WORKDIR}}`
// residual. settings.json é excluído: é gerado por merge, não tokenizado a
// partir de um template.
// (f) --vscode removido — providers foram substituídos pelo CCR

// Regressão issue #69: {{WORKDIR}} não é mais tokenizado a partir de
// paths.root — os docs/workflows resolvem a raiz do worktree principal em
// RUNTIME (`git worktree list --porcelain`). Prova de ponta: provisiona para
// um dir temporário (que simula rodar de dentro de uma worktree qualquer) e
// confirma que NENHUM arquivo sob .claude/ (walk RECURSIVO — inclui
// commands/, não só agents/skills/workflows; achado real de review: um scan
// raso deixava commands/ passar sem substituição e sem ser escaneado) carrega
// o path absoluto do dir usado no provisionamento nem o token `{{WORKDIR}}`
// residual. settings.json é excluído: é gerado por merge, não tokenizado a
// partir de um template.
test('(e) docs provisionados não têm path absoluto baked nem {{WORKDIR}} residual', async () => {
  const dir = tmpDir('src-workdir-runtime-');
  try {
    writeCanonical(dir, { repo: { owner: 'a', name: 'b' } });
    await withRoot(dir, async () => {
      const r = await claudePlugin.run(ctx(dir));
      assert.equal(r.ok, true);

      const claudeDir = nodePath.join(dir, '.claude');
      assert.ok(fsSync.existsSync(claudeDir), 'esperava .claude/ provisionado');

      const dirForward = dir.replace(/\\/g, '/');
      const allFiles = walkFiles(claudeDir).filter(f => nodePath.basename(f) !== 'settings.json');
      assert.ok(allFiles.length > 0, 'esperava arquivos provisionados em .claude/');

      const offenders = [];
      for (const full of allFiles) {
        const content = fsSync.readFileSync(full, 'utf8');
        const rel = nodePath.relative(claudeDir, full).split(nodePath.sep).join('/');
        if (content.includes('{{WORKDIR}}')) offenders.push(`${rel}: token {{WORKDIR}} residual`);
        if (content.includes(dirForward) || content.includes(dir)) {
          offenders.push(`${rel}: path absoluto do dir de provisionamento baked no conteúdo`);
        }
      }
      assert.deepEqual(offenders, [], `esperava zero ocorrência, achou: ${offenders.join('; ')}`);

      // Confirma que a resolução em runtime (não o token) é o que sobrou.
      const skillContent = fsSync.readFileSync(nodePath.join(claudeDir, 'skills', 'senescal.md'), 'utf8');
      assert.match(skillContent, /git worktree list --porcelain/, 'esperava resolução runtime de WORKDIR no skill senescal.md');
      assert.doesNotMatch(skillContent, /^WORKDIR = \S/m, 'WORKDIR não deve mais ser declarado como valor fixo');
    });
  } finally { fsSync.rmSync(dir, { recursive: true, force: true }); }
});

// TG-04 (issue #134): `color` do roster estampada no frontmatter dos agents —
// os templates perdem a cor hardcodada ({{AGENT_COLOR}}) e o instalador
// substitui pela cor do papel dono no roster (lib/roster.mjs), reportando
// divergência quando o instalado diverge do roster (AP-002/AP-008).

test('rosterColorFor: resolve a cor do roster para agents mapeados; null p/ o resto', () => {
  assert.equal(rosterColorFor('agents/pr-reviewer.md'), 'red');
  assert.equal(rosterColorFor('agents/github-implementor.md'), 'purple');
  assert.equal(rosterColorFor('workflows/x.md'), null);
  assert.equal(rosterColorFor('agents/desconhecido.md'), null);
});

test('colorDriftOf: reporta divergência instalado × roster; null quando bate ou não é agent', () => {
  assert.equal(
    colorDriftOf('agents/pr-reviewer.md', 'color: purple\n'),
    'agents/pr-reviewer.md (purple → red)',
  );
  assert.equal(colorDriftOf('agents/pr-reviewer.md', 'color: red\n'), null);
  assert.equal(
    colorDriftOf('agents/pr-reviewer.md', 'name: pr-reviewer\n'),
    'agents/pr-reviewer.md (sem cor → red)',
  );
  assert.equal(colorDriftOf('workflows/x.md', 'color: purple\n'), null);
});

test('personas concretas dos 4 papéis usam {{AGENT_COLOR}} — nenhuma cor hardcodada residual', () => {
  const files = ['github-implementor.md', 'senescal-orchestrator.md', 'pr-reviewer.md', 'spec-planner.md'];
  for (const file of files) {
    const content = fsSync.readFileSync(nodePath.join(TEMPLATES_PERSONAS_DIR, file), 'utf8');
    assert.match(content, /^color:\s*\{\{AGENT_COLOR\}\}\s*$/m, `${file}: esperava color: {{AGENT_COLOR}}`);
    assert.doesNotMatch(content, /^color:\s*(purple|blue|cyan|red)\s*$/m, `${file}: cor hardcodada residual`);
  }
});

// (model pin tests removidos — providers foram substituídos pelo CCR, não há
// mais model pin por persona no provisionamento)
