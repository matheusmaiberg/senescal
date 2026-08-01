/**
 * test/setup-run-claude.test.mjs — setup/run/claude.mjs
 *
 * Cobre a regressão real que motivou este arquivo: os templates ficaram
 * dessincronizados da instalação em produção (só 2 dos hooks eram
 * provisionados, e o `session-guard`/`pretool-guard` do template invocavam um
 * caminho vendorizado que nenhum projeto atual possui). Este teste garante
 * que `setup run claude`:
 *   (a) cria os 7 arquivos de hook em .claude/hooks/
 *   (b) mescla os 7 blocos correspondentes em settings.json (SessionStart x2,
 *       PreToolUse x4, PostToolUse x1)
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
  modelPinFor,
  applyModelLine,
  modelDriftOf,
} from '../src/setup/run/claude.mjs';

const TEMPLATES_AGENTS_DIR = nodePath.join(PACKAGE_ROOT, 'templates', 'claude', 'agents');

const EXPECTED_HOOK_FILES = [
  'session-guard.mjs',
  'session-rehydrate.mjs',
  'pretool-guard.mjs',
  'pretool-prismanage-lock.mjs',
  'pretool-package-manager.mjs',
  'pretool-test-lock-guard.mjs',
  'posttool-clear-hint.mjs',
];

function tmpDir(prefix) {
  return fsSync.realpathSync(fsSync.mkdtempSync(nodePath.join(os.tmpdir(), prefix)));
}
function writeCanonical(dir, obj = {}) {
  const d = nodePath.join(dir, '.prismanage');
  fsSync.mkdirSync(d, { recursive: true });
  fsSync.writeFileSync(nodePath.join(d, 'config.json'), JSON.stringify(obj), 'utf8');
}
async function withRoot(root, fn) {
  const prev = process.env.PRISMANAGE_ROOT;
  resetProjectRootCache(); invalidateManageConfig();
  process.env.PRISMANAGE_ROOT = root;
  try { return await fn(); }
  finally {
    resetProjectRootCache(); invalidateManageConfig();
    if (prev === undefined) delete process.env.PRISMANAGE_ROOT;
    else process.env.PRISMANAGE_ROOT = prev;
  }
}
function ctx(root, { dryRun = false, overwrite = false, vscode = false } = {}) {
  return {
    log: { info() {}, warn() {}, success() {}, error() {} },
    paths: { root },
    args: { dryRun, flags: { overwrite, vscode } },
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

test('(a) instalação limpa cria os 6 arquivos de hook', async () => {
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

test('(b) settings.json recebe os 7 blocos de hook nos eventos certos', async () => {
  const dir = tmpDir('src-hooks-settings-');
  try {
    writeCanonical(dir, { repo: { owner: 'a', name: 'b' } });
    await withRoot(dir, async () => {
      await claudePlugin.run(ctx(dir));
      const settings = readJson(nodePath.join(dir, '.claude', 'settings.json'));
      assert.equal(settings.hooks.SessionStart.length, 2, 'SessionStart: session-guard + session-rehydrate');
      assert.equal(settings.hooks.PreToolUse.length, 4, 'PreToolUse: pretool-guard + pretool-prismanage-lock + pretool-package-manager + pretool-test-lock-guard');
      assert.equal(settings.hooks.PostToolUse.length, 1, 'PostToolUse: posttool-clear-hint');

      const allCommands = [
        ...settings.hooks.SessionStart,
        ...settings.hooks.PreToolUse,
        ...settings.hooks.PostToolUse,
      ].flatMap(block => block.hooks.map(h => h.command));
      for (const file of EXPECTED_HOOK_FILES) {
        assert.ok(
          allCommands.some(c => c.includes(file)),
          `esperava comando referenciando ${file} em settings.json`,
        );
      }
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
      assert.equal(settings.hooks.SessionStart.length, 2);
      assert.equal(settings.hooks.PreToolUse.length, 4);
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

test('(g) gera agents.md consolidado a partir dos templates', async () => {
  const dir = tmpDir('src-agents-index-');
  try {
    writeCanonical(dir, { repo: { owner: 'acme', name: 'rocket' } });
    await withRoot(dir, async () => {
      const r = await claudePlugin.run(ctx(dir));
      assert.equal(r.ok, true);
      const agentsMd = fsSync.readFileSync(nodePath.join(dir, '.claude', 'agents.md'), 'utf8');
      assert.match(agentsMd, /^# Agentes prismanage/m);
      assert.match(agentsMd, /AUTO-GENERATED by prismanage setup run claude/);
      assert.match(agentsMd, /## `github-implementor`/);
      assert.doesNotMatch(agentsMd, /\*\*Modelo:\*\*/);
      assert.match(agentsMd, /- \*\*Tools:\*\* Read, Write, Edit, Bash, Glob, Grep/);
      assert.match(agentsMd, /- \*\*Versão:\*\* \d+\.\d+\.\d+ · Revisão: 2/);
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
      assert.match(claudeMd, /^# Recursos Claude Code do prismanage/m);
      assert.match(claudeMd, /AUTO-GENERATED by prismanage setup run claude/);
      assert.match(claudeMd, /## Skills/);
      assert.match(claudeMd, /### prismanage/);
      assert.match(claudeMd, /## Commands/);
      assert.match(claudeMd, /### prismanage/);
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
test('(f) --vscode provisiona perfis e atalhos do VS Code (sem segredos)', async () => {
  const dir = tmpDir('src-vscode-');
  const appDataDir = tmpDir('src-vscode-appdata-');
  const prevAppData = process.env.APPDATA;
  try {
    writeCanonical(dir, { repo: { owner: 'a', name: 'b' } });
    process.env.APPDATA = appDataDir;
    await withRoot(dir, async () => {
      const r = await claudePlugin.run(ctx(dir, { vscode: true }));
      assert.equal(r.ok, true);
      const settings = JSON.parse(fsSync.readFileSync(nodePath.join(appDataDir, 'Code', 'User', 'settings.json'), 'utf8'));
      const keybindings = JSON.parse(fsSync.readFileSync(nodePath.join(appDataDir, 'Code', 'User', 'keybindings.json'), 'utf8'));
      assert.ok('(Z.AI)' in settings['terminal.integrated.profiles.windows']);
      assert.ok('(Kimi)' in settings['terminal.integrated.profiles.windows']);
      assert.ok(keybindings.some(b => b.key === 'ctrl+shift+2'));
      assert.ok(keybindings.some(b => b.key === 'ctrl+shift+1'));
      // Nenhum segredo deve aparecer nos arquivos gerados.
      const settingsText = fsSync.readFileSync(nodePath.join(appDataDir, 'Code', 'User', 'settings.json'), 'utf8');
      assert.ok(!settingsText.includes('c4c1db31640a42c3ad3870b6208c4658.kwFfPhAllToABPf2'));
      assert.ok(!settingsText.includes('sk-kimi-'));
    });
  } finally {
    if (prevAppData === undefined) delete process.env.APPDATA;
    else process.env.APPDATA = prevAppData;
    fsSync.rmSync(dir, { recursive: true, force: true });
    fsSync.rmSync(appDataDir, { recursive: true, force: true });
  }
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
      const skillContent = fsSync.readFileSync(nodePath.join(claudeDir, 'skills', 'prismanage.md'), 'utf8');
      assert.match(skillContent, /git worktree list --porcelain/, 'esperava resolução runtime de WORKDIR no skill prismanage.md');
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

test('templates dos 4 agents usam {{AGENT_COLOR}} — nenhuma cor hardcodada residual', () => {
  const files = ['github-implementor.md', 'prismanage-orchestrator.md', 'pr-reviewer.md', 'spec-planner.md'];
  for (const file of files) {
    const content = fsSync.readFileSync(nodePath.join(TEMPLATES_AGENTS_DIR, file), 'utf8');
    assert.match(content, /^color:\s*\{\{AGENT_COLOR\}\}\s*$/m, `${file}: esperava color: {{AGENT_COLOR}}`);
    assert.doesNotMatch(content, /^color:\s*(purple|blue|cyan|red)\s*$/m, `${file}: cor hardcodada residual`);
  }
});

// TG-01 (issue #279): `model` pin opt-in via agents.personas.<role>.model —
// estampado no frontmatter do agent instalado só quando configurado (nenhum
// template ganha `model:` hardcoded); reporta divergência instalado × config
// mesmo sem `--overwrite`, no mesmo padrão de rosterColorFor/colorDriftOf.

test('modelPinFor: resolve o model configurado (agents.personas.<role>.model); null sem config/agent desconhecido', () => {
  const cfg = { agents: { personas: { implementor: { model: 'claude-opus-4-5-20260101' } } } };
  assert.equal(modelPinFor('agents/github-implementor.md', cfg), 'claude-opus-4-5-20260101');
  assert.equal(modelPinFor('agents/github-implementor.md', {}), null);
  assert.equal(modelPinFor('workflows/x.md', cfg), null);
  assert.equal(modelPinFor('agents/desconhecido.md', cfg), null);
});

test('applyModelLine: insere `model:` logo após `color:`; sem modelId não mexe no conteúdo', () => {
  const content = 'name: x\ncolor: purple\ndescription: y\n';
  assert.equal(
    applyModelLine(content, 'claude-opus-4-5-20260101'),
    'name: x\ncolor: purple\nmodel: claude-opus-4-5-20260101\ndescription: y\n',
  );
  assert.equal(applyModelLine(content, null), content);
  assert.equal(applyModelLine(content, undefined), content);
});

// Achado de review (issue #279, c1): os templates reais são CRLF — a linha
// inserida deve reutilizar o MESMO terminador da linha `color:`, sem misturar
// EOL no arquivo gerado.
test('applyModelLine: preserva o terminador de linha original (CRLF) da linha color:', () => {
  const content = 'name: x\r\ncolor: purple\r\ndescription: y\r\n';
  assert.equal(
    applyModelLine(content, 'claude-opus-4-5-20260101'),
    'name: x\r\ncolor: purple\r\nmodel: claude-opus-4-5-20260101\r\ndescription: y\r\n',
  );
});

test('modelDriftOf: reporta divergência instalado × config; null quando bate ou sem pin dos dois lados', () => {
  const cfg = { agents: { personas: { implementor: { model: 'claude-opus-4-5-20260101' } } } };
  assert.equal(
    modelDriftOf('agents/github-implementor.md', 'color: purple\n', cfg),
    'agents/github-implementor.md (sem pin → claude-opus-4-5-20260101)',
  );
  assert.equal(
    modelDriftOf('agents/github-implementor.md', 'color: purple\nmodel: claude-opus-4-5-20260101\n', cfg),
    null,
  );
  assert.equal(
    modelDriftOf('agents/github-implementor.md', 'color: purple\nmodel: claude-sonnet-4-5\n', cfg),
    'agents/github-implementor.md (claude-sonnet-4-5 → claude-opus-4-5-20260101)',
  );
  assert.equal(modelDriftOf('agents/github-implementor.md', 'color: purple\n', {}), null);
});

test('(k) sem config de model: instalação limpa não escreve linha model: em nenhum agent (nem menciona "model" no output)', async () => {
  const dir = tmpDir('src-model-none-');
  try {
    writeCanonical(dir, { repo: { owner: 'a', name: 'b' } });
    await withRoot(dir, async () => {
      const r = await claudePlugin.run(ctx(dir));
      assert.equal(r.ok, true);
      assert.doesNotMatch(r.message, /model/i);
      assert.ok(!r.details.some(d => /model/i.test(d)), 'nenhum detail deveria mencionar "model"');
      const implContent = fsSync.readFileSync(nodePath.join(dir, '.claude', 'agents', 'github-implementor.md'), 'utf8');
      assert.doesNotMatch(implContent, /^model:/m);
    });
  } finally { fsSync.rmSync(dir, { recursive: true, force: true }); }
});

test('(l) com agents.personas.<role>.model configurado + --overwrite: estampa model: logo após color:', async () => {
  const dir = tmpDir('src-model-pin-');
  try {
    writeCanonical(dir, {
      repo: { owner: 'a', name: 'b' },
      agents: { personas: { implementor: { model: 'claude-opus-4-5-20260101' } } },
    });
    await withRoot(dir, async () => {
      const r = await claudePlugin.run(ctx(dir, { overwrite: true }));
      assert.equal(r.ok, true);
      const implContent = fsSync.readFileSync(nodePath.join(dir, '.claude', 'agents', 'github-implementor.md'), 'utf8');
      // Templates reais são CRLF — aceita \r?\n (não assume LF hardcoded).
      assert.match(implContent, /^color: purple\r?\nmodel: claude-opus-4-5-20260101\r?\n/m);
    });
  } finally { fsSync.rmSync(dir, { recursive: true, force: true }); }
});

test('(m) model divergente da config é reportado mesmo sem --overwrite', async () => {
  const dir = tmpDir('src-model-drift-');
  try {
    writeCanonical(dir, { repo: { owner: 'a', name: 'b' } });
    await withRoot(dir, async () => {
      await claudePlugin.run(ctx(dir)); // instala sem pin
      // Reconfigura o projeto para pedir um pin — reinstalação SEM --overwrite
      // deve reportar a divergência (instalado sem pin → config pede pin).
      writeCanonical(dir, {
        repo: { owner: 'a', name: 'b' },
        agents: { personas: { implementor: { model: 'claude-opus-4-5-20260101' } } },
      });
      invalidateManageConfig();
      const r2 = await claudePlugin.run(ctx(dir));
      assert.equal(r2.ok, true);
      assert.ok(
        r2.details.some(d => d.includes('model divergente da config') && d.includes('github-implementor.md')),
        'esperava detail de model divergente citando github-implementor.md',
      );
      assert.match(r2.fix_hint, /model divergente da config/);
    });
  } finally { fsSync.rmSync(dir, { recursive: true, force: true }); }
});

// Regressão — review c1 (issue #279): `resolveRoleModel` chama `resolveProvider`
// incondicionalmente (mesmo sem NENHUM agents.personas.<role>.model setado).
// `modelPinFor` não pode deixar essa exceção derrubar o loop de arquivos —
// a validação fail-loud de defaultProvider já existe adiante em run() e deve
// seguir sendo o único responsável pelo ok:false amigável.
test('(n) defaultProvider mal configurado + personas vazio: modelPinFor não derruba o loop — mesmo ok:false amigável que já existia (nunca o genérico)', async () => {
  const dir = tmpDir('src-model-badprovider-');
  try {
    writeCanonical(dir, {
      repo: { owner: 'a', name: 'b' },
      agents: { defaultProvider: 'nope-not-real' },
    });
    await withRoot(dir, async () => {
      const r = await claudePlugin.run(ctx(dir));
      assert.equal(r.ok, false);
      assert.match(r.message, /defaultProvider "nope-not-real" inválido/);
      assert.doesNotMatch(r.message, /Erro não mapeado/i);
      // Prova de ponta: o loop de arquivos completou (todos os agents foram
      // escritos) ANTES do erro de defaultProvider — modelPinFor não abortou
      // o loop no meio.
      assert.ok(
        fsSync.existsSync(nodePath.join(dir, '.claude', 'agents', 'github-implementor.md')),
        'esperava o loop de arquivos ter completado antes do erro de defaultProvider',
      );
    });
  } finally { fsSync.rmSync(dir, { recursive: true, force: true }); }
});
