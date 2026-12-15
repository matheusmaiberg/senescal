/**
 * test/skills.test.mjs — Contrato das skills versionadas (templates).
 *
 * Hermético: só lê os templates em templates/claude/skills/*.md e consulta o
 * registry real de plugins via discoverAll() (mesmo discovery do contrato em
 * senescal.test.mjs). Nada de rede, gh ou FS fora do pacote.
 *
 * Trava a classe de drift skill × código:
 *  - frontmatter: name == basename do arquivo, description não-vazia;
 *  - versionamento: senescal_version = {{SENESCAL_VERSION}} (token carimbado
 *    pelo setup run claude) e agent_revision numérico >= 1;
 *  - corpo < 500 linhas (skill enxuta; detalhe mora no ponteiro);
 *  - todo comando `senescal <domain> <action> <subcommand>` citado existe no
 *    registry.
 *
 * Extração CONSERVADORA dos comandos citados (documentado): só spans de
 * código-fence (```...```) e code-spans inline (`...`) são varridos — prosa
 * solta não conta. O regex exige as 3 palavras na MESMA linha (`[ \t]+`), a
 * primeira começando com letra minúscula; placeholders (`<domain>`) e o
 * comando-raiz de 2 tokens (`senescal list github`) não casam. O 3º token
 * captura `[\w/-]+` de propósito: shorthand com barra (`sync push/pr/done`)
 * é capturado inteiro e falha — ele não é um comando executável, deve ser
 * expandido para os comandos reais.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import nodePath from 'node:path';

import { discoverAll } from '../src/_engine/discover.mjs';
import { parseFrontmatter } from '../src/lib/frontmatter.mjs';

const SKILLS_DIR = fileURLToPath(new URL('../templates/claude/skills/', import.meta.url));

function listSkillFiles() {
  return readdirSync(SKILLS_DIR)
    .filter((f) => f.endsWith('.md'))
    .sort();
}

/** Texto de todos os spans de código (fences + inline), com offset p/ linha. */
function codeSpansWithOffset(content) {
  const spans = [];
  const fenceRe = /```[^\n]*\n([\s\S]*?)```/g;
  let m;
  while ((m = fenceRe.exec(content)) !== null) {
    // start = início do CONTEÚDO do fence (depois da linha ```<lang>), não do
    // match inteiro — senão a linha reportada sai 1 antes da real.
    spans.push({ start: m.index + m[0].indexOf('\n') + 1, text: m[1] });
  }
  const withoutFences = content.replace(/```[^\n]*\n[\s\S]*?```/g, (s) => ' '.repeat(s.length));
  const inlineRe = /`([^`\n]+)`/g;
  while ((m = inlineRe.exec(withoutFences)) !== null) {
    spans.push({ start: m.index, text: m[1] });
  }
  return spans;
}

function lineOf(content, offset) {
  return content.slice(0, offset).split('\n').length;
}

const COMMAND_RE = /\bsenescal[ \t]+([a-z][\w-]*)[ \t]+([a-z][\w-]*)[ \t]+([\w][\w/-]*)/g;

function citedCommands(content) {
  const found = [];
  for (const span of codeSpansWithOffset(content)) {
    COMMAND_RE.lastIndex = 0;
    let m;
    while ((m = COMMAND_RE.exec(span.text)) !== null) {
      found.push({
        command: `${m[1]} ${m[2]} ${m[3]}`,
        line: lineOf(content, span.start + m.index),
      });
    }
  }
  return found;
}

test('skills: frontmatter válido em todo template (name=basename, description, versionamento)', () => {
  const files = listSkillFiles();
  assert.ok(files.length > 0, 'nenhum template de skill encontrado');

  for (const file of files) {
    const base = file.replace(/\.md$/, '');
    const raw = readFileSync(nodePath.join(SKILLS_DIR, file), 'utf8');
    const { meta, body } = parseFrontmatter(raw, file);

    assert.equal(meta.name, base, `${file}: frontmatter name "${meta.name}" ≠ basename "${base}"`);

    const description = Array.isArray(meta.description)
      ? meta.description.join(' ')
      : String(meta.description ?? '');
    assert.ok(description.trim().length > 0, `${file}: description vazia/ausente`);

    assert.equal(
      meta.senescal_version,
      '{{SENESCAL_VERSION}}',
      `${file}: senescal_version deve ser o token {{SENESCAL_VERSION}} (carimbado no setup)`,
    );
    assert.ok(
      typeof meta.agent_revision === 'number' && meta.agent_revision >= 1,
      `${file}: agent_revision deve ser numérico >= 1 (veio ${JSON.stringify(meta.agent_revision)})`,
    );

    const bodyLines = body.split('\n').length;
    assert.ok(bodyLines < 500, `${file}: corpo com ${bodyLines} linhas (>= 500) — enxugue e aponte p/ a fonte`);
  }
});

test('skills: todo comando senescal citado nos templates existe no registry (discoverAll)', async () => {
  const registry = new Set(
    (await discoverAll()).map((p) => `${p.domain} ${p.action} ${p.subcommand}`),
  );
  assert.ok(registry.size > 0, 'registry vazio — discoverAll não achou plugins');

  const missing = [];
  for (const file of listSkillFiles()) {
    const content = readFileSync(nodePath.join(SKILLS_DIR, file), 'utf8');
    for (const cite of citedCommands(content)) {
      if (!registry.has(cite.command)) {
        missing.push(`${file}:${cite.line} → senescal ${cite.command}`);
      }
    }
  }

  assert.deepEqual(
    missing,
    [],
    `comandos citados nas skills que NÃO existem no registry:\n${missing.join('\n')}`,
  );
});
